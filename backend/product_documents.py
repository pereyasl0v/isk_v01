"""Account-scoped descriptions and encrypted certification files for marketplace products."""
import re
import secrets
import uuid
from datetime import datetime, timezone
from pathlib import PurePosixPath
from urllib.parse import quote, unquote

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

MAX_FILE_SIZE = 15 * 1024 * 1024
MAX_FILES_PER_PRODUCT = 40
ALLOWED_EXTENSIONS = {
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".csv", ".txt", ".rtf",
    ".xml", ".odt", ".ods", ".jpg", ".jpeg", ".png", ".webp", ".zip",
}

router = APIRouter()


class ProductNote(BaseModel):
    description: str = Field(max_length=100000)


def _store():
    # Import dynamically so tests and admin migrations can replace main.store.
    from . import main
    return main.store


def _scope(request: Request, product_id: str):
    from . import main

    auth = main.authenticated(request)
    request.state.document_user = auth["user_id"]
    explicit = request.path_params.get('catalog_account')
    if explicit == 'isk':
        # Membership is checked inside the same transaction as the file operation.
        return 'catalog:' + auth['user_id']
    if not re.fullmatch(r"\d{1,30}", product_id):
        raise HTTPException(404, "Товар не найден.")
    account_id = explicit or auth.get('active_account_id')
    if account_id and main.store.get_wb_account(account_id, auth['user_id']):
        main.connected_wb_account(request, account_id)
        scope = 'wb:' + account_id
        stocks = main.store.latest(scope, 'wb_stocks') or {}
        activity = main.store.latest(scope, 'wb_activity') or {}
        known = {str(card.get('id')) for card in stocks.get('catalog') or []}
        known.update(str(row.get('nmId')) for row in stocks.get('rows') or [])
        known.update((stocks.get('products') or {}).keys())
        known.update((activity.get('articles') or {}).keys())
        known.update(str(row.get('sku')) for row in activity.get('history_orders') or [])
        if product_id not in known:
            raise HTTPException(404, "Товар не найден в текущем кабинете.")
        return scope
    if explicit:
        account = main.store.get_ozon_account(explicit, auth['user_id'])
        if not account or not account['connected']:
            raise HTTPException(404, 'Кабинет не найден.')
        scope = 'account:' + explicit
    else:
        scope = main.current(request)["client"]
    inventory = main.store.latest(scope, "inventory") or {}
    if not any(str(product.get("id") or product.get("product_id")) == product_id for product in inventory.get("products", [])):
        raise HTTPException(404, "Товар не найден в текущем кабинете.")
    return scope


def _aad(scope: str, product_id: str, document_id: str):
    return ("isk-product-document-v1:" + scope + ":" + product_id + ":" + document_id).encode("utf-8")


def _encrypt_file(raw: bytes, key: bytes, scope: str, product_id: str, document_id: str):
    if not key:
        raise HTTPException(503, "Ключ шифрования недоступен.")
    nonce = secrets.token_bytes(12)
    return nonce + AESGCM(key).encrypt(nonce, raw, _aad(scope, product_id, document_id))


def _decrypt_file(encrypted: bytes, key: bytes, scope: str, product_id: str, document_id: str):
    if not key:
        raise HTTPException(503, "Ключ шифрования недоступен.")
    return AESGCM(key).decrypt(encrypted[:12], encrypted[12:], _aad(scope, product_id, document_id))


def _filename(request: Request):
    raw = request.headers.get("X-File-Name", "")
    try:
        name = unquote(raw, encoding="utf-8", errors="strict")
    except UnicodeError:
        raise HTTPException(422, "Некорректное имя файла.") from None
    name = name.replace("\\", "/").split("/")[-1].strip()
    if (not name or len(name) > 180 or any(ord(ch) < 32 for ch in name)
            or PurePosixPath(name).suffix.lower() not in ALLOWED_EXTENSIONS):
        raise HTTPException(422, "Разрешены PDF, Office, изображения, текстовые документы и ZIP (имя до 180 символов).")
    return name


def _document_dict(row):
    return {"id": row[0], "name": row[1], "size": row[2], "added_at": row[3]}


def _locations(request, db, scope, product_id):
    """The authenticated card identifies a product. Never accept folder IDs from clients."""
    from .catalog import workspace
    user = request.state.document_user
    _, data = workspace(_store(), db, user)
    if scope == 'catalog:' + user:
        if product_id not in data.get('products', {}):
            raise HTTPException(404, 'Товар не найден.')
        return group_locations(user, data, product_id)
    key = scope + ":" + product_id
    group = data["groups"].get(key)
    if not group:
        return [(scope, product_id)]
    return group_locations(user, data, group)


def group_locations(user, data, group):
    folders = [group, *data.get("folders", {}).get(group, [])]
    shared = [("catalog:" + user, folder) for folder in folders]
    members = [tuple(k.rsplit(":", 1)) for k, g in sorted(data["groups"].items()) if g == group]
    return shared + members


def description_for(store, db, locations):
    texts = []
    for location in locations:
        row = db.execute("SELECT payload FROM product_notes WHERE client=? AND product_id=?", location).fetchone()
        if row:
            text = store._decode_payload(row[0]).get("description", "")
            if location[0].startswith("catalog:"):
                return text
            if text and text not in texts:
                texts.append(text)
    return "\n\n".join(texts)


def write_note(store, db, location, text):
    db.execute(
        """INSERT INTO product_notes(client,product_id,payload,updated_at)
           VALUES(?,?,?,?) ON CONFLICT(client,product_id)
           DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at""",
        (*location, store._encode_payload({"description": text}), datetime.now(timezone.utc).isoformat()),
    )


def merge_details(store, db, user, data, target, keys):
    # Keep ciphertext in its original folder so links and encryption context stay valid.
    texts, folders = [], []
    for key in keys:
        old = key if key in data.get("products", {}) else data["groups"].get(key)
        locations = group_locations(user, data, old) if old else [tuple(key.rsplit(":", 1))]
        text = description_for(store, db, locations)
        if text and text not in texts:
            texts.append(text)
        if old:
            if old != target:
                folders.append(old)
            folders.extend(data.setdefault("folders", {}).pop(old, []))
    if folders:
        data.setdefault("folders", {})[target] = folders
    write_note(store, db, ("catalog:" + user, target), "\n\n".join(texts))


def _file_location(db, locations, document_id):
    row = db.execute("SELECT client,product_id FROM product_documents WHERE id=?", (document_id,)).fetchone()
    if row not in locations:
        raise HTTPException(404, "Файл не найден.")
    return row


@router.get("/api/catalog/{catalog_account}/products/{product_id}/details")
@router.get("/api/products/{product_id}/details")
def get_product_details(product_id: str, request: Request):
    scope = _scope(request, product_id)
    store = _store()
    with store.db() as db:
        db.execute("BEGIN")
        locations = _locations(request, db, scope, product_id)
        description = description_for(store, db, locations)
        attachments = [row for location in locations for row in db.execute(
            "SELECT id,filename,byte_size,added_at FROM product_documents WHERE client=? AND product_id=?",
            location)]
        attachments.sort(key=lambda row: row[3], reverse=True)
    return {"description": description, "documents": [_document_dict(item) for item in attachments]}


@router.put("/api/catalog/{catalog_account}/products/{product_id}/details")
@router.put("/api/products/{product_id}/details")
def save_product_details(product_id: str, body: ProductNote, request: Request):
    scope = _scope(request, product_id)
    store = _store()
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        locations = _locations(request, db, scope, product_id)
        limit = max(10000, len(description_for(store, db, locations))) if locations[0][0].startswith("catalog:") else 4000
        if len(body.description) > limit:
            raise HTTPException(422, f"Максимальная длина заметки — {limit} символов.")
        write_note(store, db, locations[0], body.description)
    return {"description": body.description, "saved": True}


@router.post("/api/catalog/{catalog_account}/products/{product_id}/documents", status_code=201)
@router.post("/api/products/{product_id}/documents", status_code=201)
async def upload_product_document(product_id: str, request: Request):
    scope = _scope(request, product_id)
    name = _filename(request)
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/octet-stream":
        raise HTTPException(415, "Ожидался файл в бинарном формате.")
    if int(request.headers.get("content-length") or "0") > MAX_FILE_SIZE:
        raise HTTPException(413, "Максимальный размер файла — 15 МБ.")

    # Enforce the limit during streaming even if Content-Length is missing/forged.
    content = bytearray()
    async for chunk in request.stream():
        if len(content) + len(chunk) > MAX_FILE_SIZE:
            raise HTTPException(413, "Максимальный размер файла — 15 МБ.")
        content.extend(chunk)
    if not content:
        raise HTTPException(422, "Нельзя загрузить пустой файл.")

    store = _store()
    document_id = uuid.uuid4().hex
    created = datetime.now(timezone.utc).isoformat()
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        locations = _locations(request, db, scope, product_id)
        scope, product_id = locations[0]
        encrypted = _encrypt_file(bytes(content), store.encryption_key, scope, product_id, document_id)
        count = sum(db.execute(
            "SELECT COUNT(*) FROM product_documents WHERE client=? AND product_id=?", location
        ).fetchone()[0] for location in locations)
        if count >= MAX_FILES_PER_PRODUCT:
            raise HTTPException(409, "На один товар можно прикрепить максимум 40 файлов.")
        db.execute(
            """INSERT INTO product_documents(id,client,product_id,filename,byte_size,added_at,ciphertext)
               VALUES(?,?,?,?,?,?,?)""",
            (document_id, scope, product_id, name, len(content), created, encrypted),
        )
    return {"id": document_id, "name": name, "size": len(content), "added_at": created}


@router.get("/api/catalog/{catalog_account}/products/{product_id}/documents/{document_id}")
@router.get("/api/products/{product_id}/documents/{document_id}")
def download_product_document(product_id: str, document_id: str, request: Request):
    scope = _scope(request, product_id)
    store = _store()
    with store.db() as db:
        db.execute("BEGIN")
        scope, product_id = _file_location(db, _locations(request, db, scope, product_id), document_id)
        row = db.execute(
            """SELECT filename,ciphertext FROM product_documents
               WHERE id=? AND client=? AND product_id=?""",
            (document_id, scope, product_id),
        ).fetchone()
    if not row:
        raise HTTPException(404, "Файл не найден.")
    try:
        raw = _decrypt_file(row[1], store.encryption_key, scope, product_id, document_id)
    except (ValueError, TypeError):
        raise HTTPException(500, "Не удалось расшифровать файл.") from None
    return Response(
        content=raw,
        media_type="application/octet-stream",
        headers={"Content-Disposition": "attachment; filename*=UTF-8''" + quote(row[0], safe="")},
    )


@router.delete("/api/catalog/{catalog_account}/products/{product_id}/documents/{document_id}")
@router.delete("/api/products/{product_id}/documents/{document_id}")
def delete_product_document(product_id: str, document_id: str, request: Request):
    scope = _scope(request, product_id)
    store = _store()
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        scope, product_id = _file_location(db, _locations(request, db, scope, product_id), document_id)
        result = db.execute(
            "DELETE FROM product_documents WHERE id=? AND client=? AND product_id=?",
            (document_id, scope, product_id),
        )
        if result.rowcount == 0:
            raise HTTPException(404, "Файл не найден.")
    return {"deleted": True}
