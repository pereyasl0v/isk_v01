"""Compare adjacent WB stock snapshots. Only return product-level aggregates."""
from .catalog_movement import movement

PAGE = 20
ACCEPTED = {'accepted', 'pickup'}


def point(data, sku, fallback):
    rows = [r for r in data.get('rows') or [] if str(r['nmId']) == sku]
    fbw = [r for r in rows if r.get('model') == 'FBW']
    fbs = [r for r in rows if r.get('model') == 'FBS']
    values = movement(fbw, True, sku, data.get('pending_fbw'))
    values['available'] = sum(r['quantity'] for r in fbw) if fbw else None
    values['seller'] = sum(r['quantity'] for r in fbs) if fbs else None
    stages = data.get('fbs_stages')
    mapping = data.get('fbs_articles') or {}
    active = None
    if isinstance(stages, dict):
        active = {rid: stage for rid, stage in stages.items()
                  if mapping.get(rid, fallback.get(rid)) == sku}
        if any(stage != 'closed' and rid not in mapping and rid not in fallback
               for rid, stage in stages.items()):
            # A missing product mapping could change this product's total.
            active = None
    values['accepted'] = (sum(s in ACCEPTED for s in active.values())
                          if active is not None else None)
    return values, active


def compare(current, previous):
    values, stages = current
    old, before = previous or ({}, None)
    delta = {key: value-old[key] if value is not None and old.get(key) is not None else None
             for key,value in values.items()}
    new = unseen = closed = None
    if stages is not None and before is not None:
        accepted = {rid for rid,stage in stages.items() if stage in ACCEPTED}
        new = sum(before.get(rid) == 'pending' for rid in accepted)
        unseen = sum(rid not in before for rid in accepted)
        closed = sum(stage in ACCEPTED and stages.get(rid) == 'closed'
                     for rid,stage in before.items())
    return dict(**values, delta=delta, received=new, firstSeen=unseen, closed=closed)


def history(store, scope, sku, before=None):
    query = "SELECT id,at,payload FROM snapshots WHERE client=? AND kind='wb_stocks'"
    params = [scope]
    if before is not None:
        query += ' AND id<?'
        params.append(before)
    with store.db() as db:
        snapshots = db.execute(query+' ORDER BY id DESC LIMIT ?', (*params, PAGE+1)).fetchall()
    activity = store.latest(scope, 'wb_activity') or {}
    fallback = {r['id']:str(r['sku']) for r in activity.get('history_orders') or []
                if r.get('model') == 'FBS' and r.get('sku')}
    previous = None
    result = []
    for sid, at, raw in reversed(snapshots):
        current = point(store._decode_payload(raw), sku, fallback)
        result.append(dict(id=sid, at=at, **compare(current, previous)))
        previous = current
    rows = result[::-1][:PAGE]
    return dict(rows=rows, before=rows[-1]['id'] if len(result)>PAGE else None)
