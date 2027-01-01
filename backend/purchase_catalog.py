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


def bind_shipment(store, db, user, draft, calculated, cards, previous=()):
    revision, data = workspace(store, db, user)
    items = options(data, cards)
    products = data.setdefault('products', {})
    groups, names = data['groups'], data['names']
    lines, ids = [], {}
    changed = False
    # Resolve against a fixed snapshot. Never return an uncommitted ID as a choice.
    previous_ids = {row['id']: row.get('catalogId') for row in previous}
    decisions = [resolve(line, items, groups, previous_ids) for line in draft['products']]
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
        lines.append({**line, 'catalogId': key})
    if changed:
        save_workspace(store, db, user, revision, data)
    return {'data': {**draft, 'products': lines},
            'calculated': {**calculated, 'products': [
                {**row, 'catalogId': ids[row['id']]} for row in calculated['products']
            ]}}
