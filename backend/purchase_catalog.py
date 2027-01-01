"""Resolve purchase lines against the user's catalog inside the shipment transaction."""
import re
import unicodedata
from uuid import uuid4

from fastapi import HTTPException

from .catalog import sources, workspace, save_workspace


def normalized(value):
    return ' '.join(unicodedata.normalize('NFKC', value or '').casefold().replace('ё', 'е').split())


def listings(store, user):
    accounts = [{**a, 'marketplace': market} for market, rows in (
        ('ozon', store.list_ozon_accounts(user)), ('wb', store.list_wb_accounts(user))
    ) for a in rows]
    return [card for *_, cards in sources(store, accounts) for card in cards]


def options(data, cards):
    """Include standalone marketplace listings, linked pairs and unlisted purchases."""
    result = {}
    for key, meta in data.get('products', {}).items():
        result[key] = dict(id=key, name=data['names'][key], article=meta.get('article', ''),
                           aliases=list(meta.get('aliases', [])), markets=[])
    for card in cards:
        key = data['groups'].get(card['key'], card['key'])
        item = result.setdefault(key, dict(id=key, name=data['names'].get(key) or card['name'],
                                           article='', aliases=[], markets=[]))
        item['markets'].append(('WB ' if card['market'] == 'wb' else 'Ozon ') + card['id'])
        if card['name'] != item['name'] and card['name'] not in item['aliases']:
            item['aliases'].append(card['name'])
    return result


def catalog_choices(store, user):
    with store.db() as db:
        _, data = workspace(store, db, user)
    return list(options(data, listings(store, user)).values())


def similar(a, b):
    if min(len(a), len(b)) < 4:
        return False
    if a in b or b in a:
        return True
    left, right = (set(re.findall(r'\w{3,}', text)) for text in (a, b))
    return len(left & right) >= 2 and len(left & right) * 2 >= min(len(left), len(right))


def resolve(line, items, groups, previous):
    key = line.get('catalogId')
    if key and key != 'new':
        key = groups.get(key, key)
        if key not in items:
            raise HTTPException(409, f'«{line["name"]}» больше недоступен. Выберите товар заново.')
        return key, None
    name, code = normalized(line['name']), normalized(line.get('article'))
    exact, close = [], []
    for item in items.values():
        names = [normalized(s) for s in (item['name'], *item['aliases'])]
        article = normalized(item['article'])
        if name in names and not (code and article and code != article):
            exact.append(item)
        elif (article and article == code) or any(similar(name, s) or name == s for s in names):
            close.append(item)
    # A corrected purchase-line label must not silently replace an existing link.
    prior = items.get(previous.get(line['id']))
    if prior and key != 'new' and prior not in exact:
        choices = [prior, *exact, *(item for item in close if item != prior)]
        return None, dict(id=line['id'], name=line['name'], candidates=choices[:12],
                          allowNew=not exact, previous=prior['id'])
    if len(exact) > 1 and code:
        same = [item for item in exact if normalized(item['article']) == code]
        if len(same) == 1:
            return same[0]['id'], None
    if len(exact) == 1:
        return exact[0]['id'], None
    if not exact and (key == 'new' or not close):
        return None, None
    return None, dict(id=line['id'], name=line['name'], candidates=(exact or close)[:12],
                      allowNew=not exact)


def bind_shipment(store, db, user, draft, calculated, cards, previous=None, *, historical=False):
    # Keep catalog references alongside the original cost snapshot. Some historical
    # records contain just names or totals, without item IDs or calculated rows.
    snapshot = {'data': draft, 'calculated': calculated}
    if not calculated.get('products'):
        return snapshot
    revision, data = workspace(store, db, user)
    items = options(data, cards)
    products = data.setdefault('products', {})
    groups, names = data['groups'], data['names']
    ids = {}
    changed = False
    # Resolve against a fixed snapshot. Never return an uncommitted ID as a choice.
    if historical:
        decisions = [(historical_match(line, items), None) for line in draft['products']]
    else:
        retired = data.get('retired', {})
        decisions = []
        for line in draft['products']:
            key = line.get('catalogId')
            if key in retired and key not in items:
                line = {**line, 'catalogId': None}
            decisions.append(resolve(line, items, groups, previous or {}))
    conflicts = [choice for _, choice in decisions if choice]
    if conflicts:
        raise HTTPException(409, {'message': 'Уточните товары поставки', 'matches': conflicts})
    created = {}
    for line, (key, _) in zip(draft['products'], decisions):
        identity = normalized(line['name']), normalized(line.get('article'))
        key = groups.get(key, key) if key else created.get(identity)
        if key is None:
            key = created[identity] = uuid4().hex
            names[key] = line['name']
        elif ':' in key:
            # Give a standalone listing an independent identity before referencing it.
            listing = key
            key = uuid4().hex
            groups[listing] = key
            names[key] = names.pop(listing, items[listing]['name'])
        if key not in products:
            data.get('retired', {}).pop(key, None)
            products[key] = {'article': line.get('article', ''), 'aliases': []}
            changed = True
        meta = products[key]
        if not meta['article'] and line.get('article'):
            meta['article'] = line['article']
            changed = True
        if normalized(line['name']) != normalized(names[key]) and line['name'] not in meta['aliases']:
            meta['aliases'].append(line['name'])
            changed = True
        ids[line['id']] = key
    if changed:
        save_workspace(store, db, user, revision, data)
    snapshot['catalogLinks'] = ids
    return snapshot


def linked_data(snapshot):
    ids = snapshot.get('catalogLinks')
    draft = snapshot['data']
    if not ids:
        return draft
    return {**draft, 'products': [{**line, 'catalogId': ids[line['id']]} for line in draft['products']]}


def historical_match(line, items):
    """Match short procurement labels only to one compatible catalog entry."""
    name = normalized(line['name'])
    code = normalized(line.get('article'))
    words = set(re.findall(r'\w+', name))
    exact, short = [], []
    for item in items.values():
        article = normalized(item['article'])
        if code and article and article != code:
            continue
        labels = [normalized(s) for s in (item['name'], *item['aliases'])]
        if name in labels:
            exact.append(item['id'])
        elif (item['markets'] and not article and not code and
              (len(words) >= 2 or len(name) >= 9) and not name.isnumeric() and
              any(words and words <= set(re.findall(r'\w+', title)) for title in labels)):
            short.append(item['id'])
    if len(exact) > 1:
        local = [key for key in exact if not items[key]['markets']]
        if len(local) == 1:
            return local[0]
    matches = exact or short
    return matches[0] if len(matches) == 1 else None


def backfill_purchases(store):
    """Upgrade each user's legacy shipments atomically without recalculating prices."""
    import logging
    with store.db() as db:
        users = db.execute('SELECT DISTINCT user_id FROM purchase_shipments').fetchall()
    for (user,) in users:
        try:
            with store.db() as db:
                if workspace(store, db, user)[1].get('purchaseHistoryV1'):
                    continue
            cards = listings(store, user)
            with store.db() as db:
                db.execute('BEGIN IMMEDIATE')
                _, data = workspace(store, db, user)
                if data.get('purchaseHistoryV1'):
                    continue
                rows = db.execute('SELECT id,payload FROM purchase_shipments WHERE user_id=? ORDER BY created_at,id',
                                  (user,)).fetchall()
                for sid, raw in rows:
                    snapshot = store._decode_payload(raw)
                    if 'catalogLinks' in snapshot:
                        continue
                    draft = snapshot.get('data') or {}
                    lines = draft.get('products') or []
                    costs = snapshot.get('calculated') or {}
                    if not lines or not costs.get('products') or not draft.get('selectedRoute'):
                        continue
                    ids = {row.get('id') for row in costs['products']}
                    if not all(row.get('name') and row.get('id') and row['id'] in ids for row in lines):
                        continue
                    linked = bind_shipment(store, db, user, draft, costs, cards, historical=True)
                    snapshot['catalogLinks'] = linked['catalogLinks']
                    db.execute('UPDATE purchase_shipments SET payload=? WHERE user_id=? AND id=?',
                               (store._encode_payload(snapshot), user, sid))
                revision, data = workspace(store, db, user)
                data['purchaseHistoryV1'] = True
                save_workspace(store, db, user, revision, data)
        except Exception:
            # One damaged archive must not block other users or the next startup retry.
            logging.getLogger(__name__).exception('Could not link historical purchases')


def prune_products(store, db, user):
    """Remove local products only after their last shipment line disappears."""
    revision, data = workspace(store, db, user)
    products = data.get('products', {})
    unused = set(products)
    if not unused:
        return
    for (raw,) in db.execute('SELECT payload FROM purchase_shipments WHERE user_id=?', (user,)):
        unused.difference_update(store._decode_payload(raw).get('catalogLinks', {}).values())
        if not unused:
            return
    linked = set(data['groups'].values())
    for key in unused:
        del products[key]
        # Preserve marketplace groups and their shared notes. Old calculations
        # can still be reused, but must resolve removed IDs by name again.
        if key not in linked:
            data['names'].pop(key, None)
        data.setdefault('retired', {})[key] = True
    save_workspace(store, db, user, revision, data)


def cleanup_legacy_products(store):
    with store.db() as db:
        users = db.execute('SELECT user_id FROM catalog_links').fetchall()
    for (user,) in users:
        try:
            with store.db() as db:
                db.execute('BEGIN IMMEDIATE')
                prune_products(store, db, user)
        except Exception:
            import logging
            logging.getLogger(__name__).exception('Could not clean up expired purchase links')


def current_products(draft, catalog, legacy=None):
    """Resolve labels by stable ID without modifying saved purchase snapshots."""
    rows = []
    for row in draft.get('products', []):
        key = row.get('catalogId')
        if not key and legacy:
            key = legacy.get((row.get('id'), normalized(row.get('name'))))
        key = catalog['groups'].get(key, key)
        name = catalog['names'].get(key)
        rows.append({**row, 'name': name, 'catalogId': key} if name else row)
    return {**draft, 'products': rows}


def shipment_view(store, user, snapshot):
    with store.db() as db:
        _, catalog = workspace(store, db, user)
    data = current_products(linked_data(snapshot), catalog)
    calculated = snapshot['calculated']
    labels = {p['id']: p['name'] for p in data['products'] if p.get('catalogId')}
    if labels and calculated.get('products'):
        calculated = {**calculated, 'products': [
            {**p, 'name': labels[p['id']]} if p['id'] in labels else p
            for p in calculated['products']]}
    return {**snapshot, 'data': data, 'calculated': calculated}


def archive_view(store, db, user, catalog, record_id, title, draft):
    # Older calculations may predate catalogId. Only reuse an unambiguous
    # link from their own shipment with the same line ID and original label.
    legacy = {}
    if any(not p.get('catalogId') for p in draft.get('products', [])):
        for (raw,) in db.execute('SELECT payload FROM purchase_shipments WHERE user_id=? AND calculation_id=?',
                                 (user, record_id)):
            shipment = store._decode_payload(raw)
            for p in shipment.get('data', {}).get('products', []):
                key = shipment.get('catalogLinks', {}).get(p.get('id'))
                if key:
                    identity = (p['id'], normalized(p['name']))
                    if legacy.setdefault(identity, key) != key:
                        legacy[identity] = None
    current = current_products(draft, catalog, legacy)

    def generated_title(data):
        names = [p['name'].strip() for p in data['products'] if p.get('name')]
        return (', '.join(names[:2]) + (f' +{len(names)-2}' if len(names)>2 else ''))[:150]

    if draft.get('products') and title == generated_title(draft):
        title = generated_title(current)
    return title, current
