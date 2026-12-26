"""Readable account-scoped analytical database export; never a server backup."""
import errno
import json
import logging
import os
import sqlite3
import tempfile
import zipfile
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated

from anyio import CancelScope
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, FiniteFloat, model_validator
from starlette.concurrency import run_in_threadpool

router = APIRouter()
logger = logging.getLogger(__name__)
Amount = Annotated[FiniteFloat, Field(ge=0, le=1_000_000_000)]


class FinanceSettings(BaseModel):
    taxRate: Amount = 6
    vatRate: Amount = 0
    operationalExpenses: Amount = 0
    operationalIncome: Amount = 0


class ExportContext(BaseModel):
    date_from: date
    date_to: date
    selected_day: date | None = None
    finance_settings: FinanceSettings | None = None

    @model_validator(mode='after')
    def valid_period(self):
        if self.date_from > self.date_to:
            raise ValueError('Дата окончания не может быть раньше даты начала.')
        return self


def referenced_costs(value, ozon_skus, wb_keys):
    if isinstance(value, dict):
        if value.get('sku') is not None:
            ozon_skus.add(str(value['sku']))
        if value.get('nmId') is not None:
            wb_keys.add('|'.join(str(value.get(key) if value.get(key) is not None else '') for key in ('nmId','size','barcode')))
        for item in value.values():
            referenced_costs(item, ozon_skus, wb_keys)
    elif isinstance(value, list):
        for item in value:
            referenced_costs(item, ozon_skus, wb_keys)


def snapshot_selection(database, destination, selections):
    # Keep the read lock only for the filtered SQL copy, never during decryption or ZIP.
    with closing(sqlite3.connect(destination, uri=True, timeout=30)) as snapshot:
        snapshot.execute('ATTACH DATABASE ? AS live', (database.as_uri() + '?mode=ro',))
        with snapshot:
            snapshot.execute('BEGIN')
            for table, where, params in selections:
                snapshot.execute(
                    f'CREATE TABLE main."{table}" AS SELECT * FROM live."{table}" WHERE {where}',
                    params,
                )


def build_export(store, account_id, marketplace, context):
    database = Path(store.path).resolve()
    directory = tempfile.TemporaryDirectory(prefix='isk-analytics-', dir=database.parent)
    try:
        db_path = directory.name + '/database.sqlite3'
        archive_path = directory.name + '/analytics.zip'
        scope = ('wb:' if marketplace == 'wb' else 'account:') + account_id
        manifest = {'format': 'isk-analytics-export', 'version': 2,
                    'exported_at': datetime.now(timezone.utc).isoformat(),
                    'marketplace': marketplace, 'account_id': account_id,
                    'scope': scope, 'date_from': context['date_from'], 'date_to': context['date_to'],
                    'history': 'selected_period', 'tables': {},
                    'primary_fact_table': 'digitization_days',
                    'reference_tables': ['digitization_periods', 'digitization_product_costs' if marketplace == 'ozon' else 'wb_finance_inputs'],
                    'excluded': ['API tokens and credentials', 'authentication and other users',
                                 'attachments and general business tables']}
        snapshot_path = directory.name + '/source.sqlite3'
        first, last = context['date_from'], context['date_to']
        ozon_skus, wb_keys = set(), set()
        available_days = set()
        selections = [
            ('digitization_days', 'client=? AND day>=? AND day<=?', (scope, first, last)),
            ('digitization_periods', 'client=? AND date_from>=? AND date_to<=?', (scope, first, last)),
        ]
        if marketplace == 'ozon':
            selections += [('digitization_product_costs', 'account_id=?', (account_id,))]
        else:
            selections += [('wb_finance_inputs', 'account_id=?', (account_id,))]
        snapshot_selection(database, snapshot_path, selections)
        with closing(sqlite3.connect(snapshot_path)) as source, closing(sqlite3.connect(db_path)) as target, zipfile.ZipFile(
                archive_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for table, _, _ in selections:
                columns = [(row[1], row[2]) for row in source.execute('PRAGMA table_info('+table+')')
                           if row[1] != 'ciphertext']
                names = [name for name, _ in columns]
                quoted = ','.join('"'+name+'"' for name in names)
                target.execute('CREATE TABLE "'+table+'" (' + ','.join('"'+name+'" '+kind for name, kind in columns) + ')')
                cursor = source.execute('SELECT '+quoted+' FROM "'+table+'"')
                count = 0
                with archive.open(table+'.jsonl', 'w') as stream:
                    for raw in cursor:
                        row = dict(zip(names, raw))
                        if table == 'digitization_product_costs' and row['sku'] not in ozon_skus:
                            continue
                        if table == 'wb_finance_inputs':
                            key = row['input_key']
                            if not (key == 'tax_rate' or key.startswith('cost:') and key[5:] in wb_keys
                                    or key.startswith('expense:') and first <= key[8:] <= last):
                                continue
                        for key in ('payload', 'products_payload'):
                            if row.get(key) is not None:
                                row[key] = store._decode_payload(row[key])
                        if table in ('digitization_days', 'digitization_periods'):
                            referenced_costs(row['payload'], ozon_skus, wb_keys)
                        if table == 'digitization_days':
                            available_days.add(row['day'])
                        encoded = json.dumps(row, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
                        stream.write((encoded+'\n').encode('utf-8'))
                        values = [json.dumps(row[name], ensure_ascii=False, allow_nan=False) if name in ('payload','products_payload') and row[name] is not None else row[name] for name in names]
                        target.execute('INSERT INTO "'+table+'" VALUES ('+','.join('?' for _ in names)+')', values)
                        count += 1
                manifest['tables'][table] = count
            first_day, last_day = date.fromisoformat(first), date.fromisoformat(last)
            manifest['daily_coverage'] = {'available_days': sorted(available_days), 'missing_days': [
                (first_day+timedelta(days=i)).isoformat() for i in range((last_day-first_day).days+1)
                if (first_day+timedelta(days=i)).isoformat() not in available_days]}
            target.execute('CREATE TABLE export_context (payload TEXT NOT NULL)')
            target.execute('INSERT INTO export_context VALUES (?)', (json.dumps(context, ensure_ascii=False),))
            target.commit()
            archive.write(db_path, 'database.sqlite3')
            archive.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2))
            archive.writestr('ui-context.json', json.dumps(context, ensure_ascii=False, indent=2))
            archive.writestr('README.txt',
                'ИСК: экспорт сохранённой оцифровки одного кабинета за выбранный период включительно.\n'
                'database.sqlite3 — читаемая SQLite; *.jsonl — те же таблицы по строкам JSON.\n'
                'payload расшифрован. manifest.json содержит число строк и даты выгрузки.\n'
                'ui-context.json — выбранный период и параметры расчёта на экране (не факты API).\n'
                'Дневные факты — основной источник. Старые периоды служат справочными снимками внутри выбранных дат.\n'
                'Периоды могут пересекаться: их нельзя суммировать поверх дневных фактов.\n'
                'Себестоимость включена только для товаров в выбранных фактах; ставка налога — справочный параметр.\n'
                'Расходы WB включены только за выбранные даты. Общие бизнес-таблицы и история других дат исключены.\n'
                'Вложения, общие бизнес-таблицы, ключи API, пароли и сессии исключены.\n'
                'Это выгрузка для сверки аналитики, не резервная копия сервера. Новых запросов к маркетплейсу нет.\n'
                'Данные, которые ещё не загружены в ИСК, в архив не добавляются.\n')
        os.remove(snapshot_path)
        os.remove(db_path)
        return directory, archive_path
    except BaseException:
        directory.cleanup()
        raise


class ExportResponse(FileResponse):
    def __init__(self, directory, path, **kwargs):
        self.directory = directory
        super().__init__(path, **kwargs)

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            with CancelScope(shield=True):
                await run_in_threadpool(self.directory.cleanup)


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
    try:
        directory, path = build_export(main.store, account_id, marketplace,
                                       body.model_dump(mode='json', exclude_none=True))
    except Exception as exc:
        code = getattr(exc, 'sqlite_errorcode', 0) & 255
        reason = getattr(exc, 'sqlite_errorname', getattr(exc, 'errno', None))
        logger.error('Analytics export failed: marketplace=%s error=%s code=%s',
                     marketplace, type(exc).__name__, reason)
        if code == sqlite3.SQLITE_FULL or getattr(exc, 'errno', None) in (errno.ENOSPC, getattr(errno, 'EDQUOT', -1)):
            raise HTTPException(507, 'На сервере недостаточно места для архива. Сократите период выгрузки или освободите место.') from None
        if code in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            raise HTTPException(503, 'База данных занята. Повторите выгрузку через минуту.') from None
        raise HTTPException(500, 'Не удалось сформировать архив. Подробности записаны в журнал сервера.') from None
    return ExportResponse(directory, path, media_type='application/zip',
        filename='isk-'+marketplace+'-analytics-'+body.date_from.isoformat()+'_'+body.date_to.isoformat()+'.zip',
        headers={'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'})
