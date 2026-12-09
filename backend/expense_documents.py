"""User-owned, encrypted receipt attachments stored in the primary database."""
import hashlib
import re
import secrets
import uuid
from datetime import datetime, timezone
from pathlib import PurePosixPath
from urllib.parse import quote, unquote

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, HTTPException, Request, Response

MAX_FILE_SIZE = 15 * 1024 * 1024
MAX_FILES = 10
EXTENSIONS = {'.pdf', '.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif',
              '.doc', '.docx', '.xls', '.xlsx', '.xml', '.txt', '.csv'}
router = APIRouter()


def _scope(request, expense_id):
    from . import main
    auth = main.authenticated(request)
    if not re.fullmatch(r'[a-zA-Z0-9-]{1,80}', expense_id):
        raise HTTPException(404, 'Расход не найден.')
    with main.store.db() as db:
        found = db.execute('SELECT 1 FROM operating_expenses WHERE user_id=? AND id=? AND deleted=0',
                           (auth['user_id'], expense_id)).fetchone()
    if not found:
        raise HTTPException(404, 'Расход не найден.')
    return main.store, str(auth['user_id'])


def _aad(user, expense, document):
    return f'isk-expense-document-v1:{user}:{expense}:{document}'.encode()


def _metadata(row):
    return dict(zip(('id', 'name', 'size', 'added_at'), row[:4]))


@router.post('/api/expenses/{expense_id}/documents', status_code=201)
async def upload_receipt(expense_id: str, request: Request):
    store, user = _scope(request, expense_id)
    try:
        name = unquote(request.headers.get('X-File-Name', ''), encoding='utf-8', errors='strict')
    except UnicodeError:
        raise HTTPException(422, 'Некорректное имя файла.') from None
    name = name.replace('\\', '/').split('/')[-1].strip()
    if not name or len(name) > 180 or any(ord(c) < 32 for c in name) or PurePosixPath(name).suffix.lower() not in EXTENSIONS:
        raise HTTPException(422, 'Выберите PDF, фото или документ с чеком. Имя файла — до 180 символов.')
    if request.headers.get('content-type', '').split(';')[0].strip().lower() != 'application/octet-stream':
        raise HTTPException(415, 'Ожидался файл в бинарном формате.')
    document_id = request.headers.get('X-Upload-Id') or uuid.uuid4().hex
    if not re.fullmatch(r'[a-zA-Z0-9-]{1,80}', document_id):
        raise HTTPException(422, 'Некорректный идентификатор загрузки.')
    try:
        length = int(request.headers.get('content-length') or '0')
    except ValueError:
        raise HTTPException(400, 'Некорректный размер файла.') from None
    if length > MAX_FILE_SIZE:
        raise HTTPException(413, 'Максимальный размер файла — 15 МБ.')
    content = bytearray()
    async for chunk in request.stream():
        if len(content) + len(chunk) > MAX_FILE_SIZE:
            raise HTTPException(413, 'Максимальный размер файла — 15 МБ.')
        content.extend(chunk)
    if not content:
        raise HTTPException(422, 'Нельзя прикрепить пустой файл.')
    if not store.encryption_key:
        raise HTTPException(503, 'Ключ шифрования недоступен.')
    digest = hashlib.sha256(content).hexdigest()
    nonce = secrets.token_bytes(12)
    encrypted = nonce + AESGCM(store.encryption_key).encrypt(nonce, bytes(content), _aad(user, expense_id, document_id))
    created = datetime.now(timezone.utc).isoformat()
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        if not db.execute('SELECT 1 FROM operating_expenses WHERE user_id=? AND id=? AND deleted=0', (user, expense_id)).fetchone():
            raise HTTPException(404, 'Расход не найден.')
        previous = db.execute('SELECT id,filename,byte_size,added_at,sha256 FROM expense_documents WHERE user_id=? AND expense_id=? AND id=?',
                              (user, expense_id, document_id)).fetchone()
        if previous:
            if previous[1] != name or previous[4] != digest:
                raise HTTPException(409, 'Идентификатор загрузки уже занят другим файлом.')
            return _metadata(previous)
        count = db.execute('SELECT COUNT(*) FROM expense_documents WHERE user_id=? AND expense_id=?', (user, expense_id)).fetchone()[0]
        if count >= MAX_FILES:
            raise HTTPException(409, 'К расходу можно прикрепить максимум 10 файлов.')
        db.execute('INSERT INTO expense_documents(user_id,expense_id,id,filename,byte_size,added_at,sha256,ciphertext) VALUES(?,?,?,?,?,?,?,?)',
                   (user, expense_id, document_id, name, len(content), created, digest, encrypted))
    return {'id': document_id, 'name': name, 'size': len(content), 'added_at': created}


@router.get('/api/expenses/{expense_id}/documents/{document_id}')
def download_receipt(expense_id: str, document_id: str, request: Request):
    store, user = _scope(request, expense_id)
    with store.db() as db:
        row = db.execute('SELECT filename,ciphertext FROM expense_documents WHERE user_id=? AND expense_id=? AND id=?',
                         (user, expense_id, document_id)).fetchone()
    if not row:
        raise HTTPException(404, 'Чек не найден.')
    try:
        raw = AESGCM(store.encryption_key).decrypt(row[1][:12], row[1][12:], _aad(user, expense_id, document_id))
    except Exception:
        raise HTTPException(500, 'Не удалось прочитать чек.') from None
    # Only recognized passive formats are previewed; Office, HEIC and any
    # unrecognized bytes download as attachments, never as active HTML/SVG.
    mime = 'application/octet-stream'
    if raw.startswith(b'%PDF-'):
        mime = 'application/pdf'
    elif raw.startswith(b'\x89PNG\r\n\x1a\n'):
        mime = 'image/png'
    elif raw.startswith(b'\xff\xd8\xff'):
        mime = 'image/jpeg'
    elif raw.startswith(b'RIFF') and raw[8:12] == b'WEBP':
        mime = 'image/webp'
    disposition = 'attachment' if mime == 'application/octet-stream' else 'inline'
    return Response(content=raw, media_type=mime, headers={
        'Content-Disposition': disposition + "; filename*=UTF-8''" + quote(row[0], safe=''),
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'"})


@router.delete('/api/expenses/{expense_id}/documents/{document_id}')
def delete_receipt(expense_id: str, document_id: str, request: Request):
    store, user = _scope(request, expense_id)
    with store.db() as db:
        db.execute('DELETE FROM expense_documents WHERE user_id=? AND expense_id=? AND id=?', (user, expense_id, document_id))
    return {'deleted': True}
