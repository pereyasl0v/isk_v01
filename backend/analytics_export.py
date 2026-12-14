"""Readable account-scoped analytical database export; never a server backup."""
import json
import os
import sqlite3
import tempfile
import zipfile
from contextlib import closing
from datetime import date, datetime, timezone
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, FiniteFloat
from starlette.background import BackgroundTask

router = APIRouter()
Amount = Annotated[FiniteFloat, Field(ge=0, le=1_000_000_000)]


class FinanceSettings(BaseModel):
    taxRate: Amount = 6
    vatRate: Amount = 0
    operationalExpenses: Amount = 0
    operationalIncome: Amount = 0


class ExportContext(BaseModel):
    date_from: date | None = None
    date_to: date | None = None
    selected_day: date | None = None
    finance_settings: FinanceSettings | None = None


SCOPED_TABLES = ('snapshots', 'api_cache', 'digitization_periods', 'digitization_days',
                 'digitization_morning_attempts', 'digitization_month_reconciliations',
                 'ozon_delivery_events', 'product_notes', 'product_documents')
SHARED_TABLES = ('operating_expenses', 'costing_workspaces', 'preliminary_cost_calculations',
                 'purchase_shipments', 'barcode_labels', 'expense_documents', 'purchase_shipment_documents')


def build_export(store, account_id, user_id, marketplace, context):
    directory = tempfile.TemporaryDirectory(prefix='isk-analytics-')
    try:
        db_path = directory.name + '/database.sqlite3'
        archive_path = directory.name + '/analytics.zip'
        scope = ('wb:' if marketplace == 'wb' else 'account:') + account_id
        manifest = {'format': 'isk-analytics-export', 'version': 1,
                    'exported_at': datetime.now(timezone.utc).isoformat(),
                    'marketplace': marketplace, 'account_id': account_id,
                    'scope': scope, 'history': 'all_saved_dates', 'tables': {},
                    'shared_context_tables': list(SHARED_TABLES),
                    'excluded': ['API tokens and credentials', 'authentication and other users',
                                 'document file contents (metadata is included)']}
        snapshot_path = directory.name + '/source.sqlite3'
        with store.db() as live, closing(sqlite3.connect(snapshot_path)) as snapshot:
            live.backup(snapshot)
        expense_ids = set()
        selections = [(table, 'client=?', (scope,)) for table in SCOPED_TABLES]
        if marketplace == 'ozon':
            selections += [('digitization_product_costs', 'account_id=?', (account_id,))]
        else:
            selections += [('wb_finance_inputs', 'account_id=?', (account_id,)),
                           ('wb_api_limits', 'account_id=?', (account_id,))]
        selections += [(table, 'user_id=?', (user_id,)) for table in SHARED_TABLES]
        with closing(sqlite3.connect('file:'+snapshot_path+'?mode=ro', uri=True)) as source, closing(sqlite3.connect(db_path)) as target, zipfile.ZipFile(
                archive_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            # One read transaction: new syncs cannot mix different database moments.
            source.execute('BEGIN')
            for table, where, params in selections:
                columns = [(row[1], row[2]) for row in source.execute('PRAGMA table_info('+table+')')
                           if row[1] != 'ciphertext']
                names = [name for name, _ in columns]
                quoted = ','.join('"'+name+'"' for name in names)
                target.execute('CREATE TABLE "'+table+'" (' + ','.join('"'+name+'" '+kind for name, kind in columns) + ')')
                cursor = source.execute('SELECT '+quoted+' FROM "'+table+'" WHERE '+where, params)
                count = 0
                with archive.open(table+'.jsonl', 'w') as stream:
                    for raw in cursor:
                        row = dict(zip(names, raw))
                        for key in ('payload', 'products_payload'):
                            if row.get(key) is not None:
                                row[key] = store._decode_payload(row[key])
                        if table == 'operating_expenses' and row['payload'].get('marketplace') not in ('common', marketplace):
                            continue
                        if table == 'operating_expenses':
                            expense_ids.add(row['id'])
                        if table == 'expense_documents' and row['expense_id'] not in expense_ids:
                            continue
                        encoded = json.dumps(row, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
                        stream.write((encoded+'\n').encode('utf-8'))
                        values = [json.dumps(row[name], ensure_ascii=False, allow_nan=False) if name in ('payload','products_payload') and row[name] is not None else row[name] for name in names]
                        target.execute('INSERT INTO "'+table+'" VALUES ('+','.join('?' for _ in names)+')', values)
                        count += 1
                manifest['tables'][table] = count
            target.execute('CREATE TABLE export_context (payload TEXT NOT NULL)')
            target.execute('INSERT INTO export_context VALUES (?)', (json.dumps(context, ensure_ascii=False),))
            target.commit()
            archive.write(db_path, 'database.sqlite3')
            archive.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2))
            archive.writestr('ui-context.json', json.dumps(context, ensure_ascii=False, indent=2))
            archive.writestr('README.txt',
                'ИСК: полный экспорт сохранённой аналитики выбранного кабинета за все даты.\n'
                'database.sqlite3 — читаемая SQLite; *.jsonl — те же таблицы по строкам JSON.\n'
                'payload и products_payload расшифрованы. manifest.json содержит число строк.\n'
                'ui-context.json — выбранный период и параметры расчёта на экране (не факты API).\n'
                'Общие расчёты и поставки принадлежат владельцу кабинета; расходы — общие и выбранного маркетплейса.\n'
                'Файлы документов не включены, только их метаданные. Ключей API, паролей и сессий нет.\n'
                'Это выгрузка для сверки аналитики, не резервная копия сервера. Новых запросов к маркетплейсу нет.\n'
                'Данные, которые ещё не загружены в ИСК, в архив не добавляются.\n')
        os.remove(snapshot_path)
        return directory, archive_path
    except BaseException:
        directory.cleanup()
        raise


@router.post('/api/accounts/{account_id}/analytics-export')
def export_analytics(account_id: str, body: ExportContext, request: Request):
    from . import main
    auth = main.authenticated(request)
    account = main.store.get_ozon_account(account_id, auth['user_id'])
    marketplace = 'ozon'
    if not account:
        account = main.store.get_wb_account(account_id, auth['user_id'])
        marketplace = 'wb'
    if not account or not account['connected']:
        raise HTTPException(404, 'Подключённый кабинет не найден.')
    directory, path = build_export(main.store, account_id, auth['user_id'], marketplace,
                                   body.model_dump(mode='json', exclude_none=True))
    return FileResponse(path, media_type='application/zip',
        filename='isk-'+marketplace+'-analytics-'+datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')+'.zip',
        headers={'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'},
        background=BackgroundTask(directory.cleanup))
