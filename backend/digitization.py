"""TrueStats-compatible Ozon digitization metrics."""
from collections import defaultdict
import math

OZON_DISCOUNT_CHANGE = '2026-12-01'

REVENUE_TYPE = 'Выручка'
RETURN_REVENUE_TYPE = 'Возврат выручки'
PARTNER_BUCKET = 'Программы партнеров'
COMMISSION_BUCKET = 'Номинальная комиссия'
ACQUIRING_BUCKET = 'Эквайринг'
DISCOUNT_BUCKET = 'Баллы за скидки'
AD_BUCKET = 'Реклама'
LOGISTICS_BUCKET = 'Логистика'
STORAGE_BUCKET = 'Хранение'
COMPENSATION_BUCKET = 'Компенсации'
PAID_ACCEPTANCE_BUCKET = 'Плат. приемка'
PENALTY_BUCKET = 'Штрафы'
OTHER_BUCKET = 'Прочие удержания'

MACHINE_BUCKETS = {
    'salecommission': COMMISSION_BUCKET,
    'logistic': LOGISTICS_BUCKET,
    'returnflowlogistic': LOGISTICS_BUCKET,
    'lastmilecourier': LOGISTICS_BUCKET,
    'deliverytohandoverplacebyozon': LOGISTICS_BUCKET,
    'pickuppointreturnacceptance': LOGISTICS_BUCKET,
    'acquiring': ACQUIRING_BUCKET,
    'promotion': AD_BUCKET,
}
RUSSIAN_BUCKETS = {
    'выручка': REVENUE_TYPE,
    'возврат выручки': RETURN_REVENUE_TYPE,
    'программы партнеров': PARTNER_BUCKET,
    'программы партнёров': PARTNER_BUCKET,
    'вознаграждение за продажу': COMMISSION_BUCKET,
    'возврат вознаграждения': COMMISSION_BUCKET,
    'эквайринг': ACQUIRING_BUCKET,
    'баллы за скидки': DISCOUNT_BUCKET,
    'продвижение с оплатой за заказ': AD_BUCKET,
    'логистика': LOGISTICS_BUCKET,
    'обратная логистика': LOGISTICS_BUCKET,
    'логистика - отмена начисления': LOGISTICS_BUCKET,
    'доставка до места выдачи': LOGISTICS_BUCKET,
    'доставка до места выдачи силами ozon': LOGISTICS_BUCKET,
    'обработка возвратов, отмен и невыкупов партнерами': LOGISTICS_BUCKET,
    'обработка возвратов, отмен и невыкупов партнёрами': LOGISTICS_BUCKET,
    'обработка отправления drop-off (сц)': LOGISTICS_BUCKET,
    'обработка отправления drop-off (сц) - отмена начисления': LOGISTICS_BUCKET,
    'размещение товаров на складе ozon': STORAGE_BUCKET,
    'размещение товаров на складе': STORAGE_BUCKET,
    'стоимость размещения': STORAGE_BUCKET,
    'хранение': STORAGE_BUCKET,
    'брак по вине ozon на складе': COMPENSATION_BUCKET,
}


def _number(value):
    if isinstance(value, bool) or value is None:
        return 0.0
    if isinstance(value, dict):
        value = value.get('amount')
    try:
        result = float(value)
    except (TypeError, ValueError):
        return 0.0
    return result if math.isfinite(result) else 0.0


def _norm(value):
    text = str(value or '').strip().casefold().replace('ё', 'е')
    text = text.replace('–', '-').replace('—', '-')
    return ' '.join(text.split())


def _percent(part, base):
    base = _number(base)
    return round(_number(part) / base * 100, 2) if base else None


def _average(total, quantity):
    quantity = _number(quantity)
    return round(_number(total) / quantity, 2) if quantity > 0 else None


def _type_catalog(type_rows):
    result = {}
    for row in type_rows:
        key = row.get('id')
        if key is None:
            continue
        name = str(row.get('name') or '').strip()
        description = str(row.get('description') or '').strip()
        result[str(key)] = {'name': name or description or str(key), 'description': description}
    return result


def _bucket(type_name, description=''):
    for value in (type_name, description):
        normalized = _norm(value)
        machine = normalized.replace('_', '').replace('-', '').replace(' ', '')
        if machine in MACHINE_BUCKETS:
            return MACHINE_BUCKETS[machine]
        if normalized in RUSSIAN_BUCKETS:
            return RUSSIAN_BUCKETS[normalized]
        if 'компенсац' in normalized or 'compensation' in normalized:
            return COMPENSATION_BUCKET
        if 'штраф' in normalized or 'penalt' in machine or machine.startswith('fine'):
            return PENALTY_BUCKET
        if (
            ('приемк' in normalized and 'возврат' not in normalized)
            or 'paidaccept' in machine
            or 'supplyaccept' in machine
            or 'warehouseaccept' in machine
        ):
            return PAID_ACCEPTANCE_BUCKET
    return OTHER_BUCKET


def _buyout_amount(item, quantity):
    if item.get('amount') is not None:
        return _number(item.get('amount'))
    return _number(item.get('buyout_price')) * quantity


def _sum_fee_bucket(rows, type_info, wanted):
    total = 0.0
    for row in rows or []:
        info = type_info.get(str(row.get('type_id')), {})
        name = str(row.get('type_name') or info.get('name') or row.get('type_id') or '')
        if _bucket(name, info.get('description', '')) == wanted:
            total += _number(row.get('amount'))
    return total


def summarize(snapshot):
    type_info = _type_catalog(snapshot.get('accrual_types') or [])
    rows = snapshot.get('accrual_rows') or []
    by_day_fee_rows = snapshot.get('by_day_fee_rows') or []
    sales_facts = snapshot.get('sales_facts') or {}
    first = str(snapshot.get('since') or snapshot.get('day') or '')
    last = str(snapshot.get('effective_to') or snapshot.get('to') or first)
    mixed = bool(first and first < OZON_DISCOUNT_CHANGE <= last)
    if mixed and not {'before_change', 'after_change'}.issubset(sales_facts):
        # A legacy aggregate cannot separate points from service adjustments.
        raise ValueError('Для переходного периода нужны дневные начисления Ozon.')
    old_facts = sales_facts['before_change'] if mixed else sales_facts
    new_facts = sales_facts['after_change'] if mixed else sales_facts
    use_revenue = mixed or first >= OZON_DISCOUNT_CHANGE
    new_gross = defaultdict(float)
    buyouts = snapshot.get('buyout_products') or []

    by_bucket = defaultdict(float)
    by_type = defaultdict(lambda: {'name': '', 'count': 0, 'amount': 0.0, 'bucket': ''})
    products = defaultdict(lambda: {
        'sku': '', 'sales_quantity': 0.0, 'sales_amount': 0.0,
        'realization': 0.0, 'discount_points': 0.0,
    })

    domestic_realization = 0.0
    return_realization = 0.0
    revenue_quantity = 0.0
    return_quantity = 0.0

    for row in rows:
        type_id = str(row.get('type_id', 'unknown'))
        info = type_info.get(type_id, {})
        type_name = str(row.get('type_name') or info.get('name') or type_id)
        official_name = str(info.get('description') or type_name or type_id)
        bucket = _bucket(type_name, info.get('description', ''))
        amount = _number(row.get('amount'))
        quantity = abs(_number(row.get('quantity')))
        signed_seller_price = _number(row.get('seller_price'))
        sku = row.get('sku')

        by_bucket[bucket] += amount
        diagnostic_key = type_id if type_id != 'unknown' else f'unknown:{type_name}'
        diagnostic = by_type[diagnostic_key]
        diagnostic['name'] = official_name
        diagnostic['bucket'] = bucket
        diagnostic['count'] += 1
        diagnostic['amount'] += amount

        if bucket == COMMISSION_BUCKET and quantity > 0 and signed_seller_price:
            gross = abs(signed_seller_price) * quantity
            is_return = signed_seller_price < 0 or amount > 0
            if use_revenue and (not mixed or str(row.get('accrual_date') or '') >= OZON_DISCOUNT_CHANGE):
                signed = -gross if is_return else gross
                new_gross[None] += signed
                if sku not in (None, '', 0, '0'):
                    new_gross[str(sku)] += signed
            if is_return:
                return_realization += gross
                return_quantity += quantity
                if sku not in (None, '', 0, '0'):
                    p = products[str(sku)]
                    p['sku'] = str(sku)
                    p['sales_quantity'] -= quantity
                    p['realization'] -= gross
            else:
                domestic_realization += gross
                revenue_quantity += quantity
                if sku not in (None, '', 0, '0'):
                    p = products[str(sku)]
                    p['sku'] = str(sku)
                    p['sales_quantity'] += quantity
                    p['realization'] += gross

    revenue = _number(sales_facts.get('revenue'))
    partner_programs = _number(sales_facts.get('partner_programs'))
    # From December bonus is a service adjustment. sale_amount already
    # includes partner programs. Marketplace buyouts are added separately.
    discount_points = 0.0
    if not use_revenue or mixed:
        discount_points = abs(_number(old_facts.get('discount_points')))
        for item in old_facts.get('products') or []:
            sku = str(item.get('sku') or '0')
            if sku != '0':
                products[sku]['sku'] = sku
                products[sku]['discount_points'] += abs(_number(item.get('discount_points')))
    if use_revenue:
        if new_facts.get('revenue') is None and (new_gross or new_facts.get('discount_points')):
            raise ValueError('Для расчёта скидки нужна выручка по дневным начислениям Ozon.')
        discount_points += new_gross[None] - _number(new_facts.get('revenue'))
        for item in new_facts.get('products') or []:
            sku = str(item.get('sku') or '0')
            if sku != '0' and item.get('revenue') is not None:
                products[sku]['sku'] = sku
                products[sku]['discount_points'] += new_gross[sku] - _number(item['revenue'])
    if not sales_facts and not use_revenue:
        revenue = by_bucket.get(REVENUE_TYPE, 0.0)
        partner_programs = by_bucket.get(PARTNER_BUCKET, 0.0)
        discount_points = abs(by_bucket.get(DISCOUNT_BUCKET, 0.0))

    buyout_gross = buyout_sales = buyout_commission = buyout_quantity = 0.0
    for item in buyouts:
        quantity = abs(_number(item.get('quantity')))
        gross = _number(item.get('seller_price_per_instance')) * quantity
        credited = _buyout_amount(item, quantity)
        buyout_gross += gross
        buyout_sales += credited
        buyout_commission += gross - credited
        buyout_quantity += quantity
        sku = item.get('sku')
        if sku not in (None, '', 0, '0'):
            p = products[str(sku)]
            p['sku'] = str(sku)
            p['sales_quantity'] += quantity
            p['realization'] += gross

    realization = domestic_realization - return_realization + buyout_gross
    sales_amount = realization - discount_points
    sales_quantity = revenue_quantity - return_quantity + buyout_quantity

    commission_domestic = abs(by_bucket.get(COMMISSION_BUCKET, 0.0))
    nominal_commission = commission_domestic + buyout_commission
    logistics = abs(by_bucket.get(LOGISTICS_BUCKET, 0.0))

    acquiring_source = _sum_fee_bucket(by_day_fee_rows, type_info, ACQUIRING_BUCKET)
    acquiring = abs(acquiring_source if by_day_fee_rows else by_bucket.get(ACQUIRING_BUCKET, 0.0))
    ad_source = _sum_fee_bucket(by_day_fee_rows, type_info, AD_BUCKET)
    order_promotion = abs(ad_source if by_day_fee_rows else by_bucket.get(AD_BUCKET, 0.0))

    placement_cost = snapshot.get('placement_cost')
    storage = abs(_number(placement_cost)) if placement_cost is not None else abs(by_bucket.get(STORAGE_BUCKET, 0.0))
    promotion_spend = snapshot.get('promotion_spend')
    advertising = order_promotion + (abs(_number(promotion_spend)) if promotion_spend is not None else 0.0)
    compensations = by_bucket.get(COMPENSATION_BUCKET, 0.0)
    paid_acceptance = abs(by_bucket.get(PAID_ACCEPTANCE_BUCKET, 0.0))
    penalties = abs(by_bucket.get(PENALTY_BUCKET, 0.0))

    known = {
        REVENUE_TYPE, RETURN_REVENUE_TYPE, PARTNER_BUCKET, COMMISSION_BUCKET,
        ACQUIRING_BUCKET, DISCOUNT_BUCKET, AD_BUCKET, LOGISTICS_BUCKET,
        STORAGE_BUCKET, COMPENSATION_BUCKET, PAID_ACCEPTANCE_BUCKET, PENALTY_BUCKET,
    }
    other_deductions = sum(
        -item['amount'] for item in by_type.values()
        if item['bucket'] not in known and item['amount'] < 0
    )

    orders = snapshot.get('orders') or {}
    decisions = snapshot.get('returns') or {}
    refusal_return_quantity = decisions.get('quantity')
    buyout_percent = None
    if refusal_return_quantity is not None and sales_quantity >= 0:
        denominator = sales_quantity + _number(refusal_return_quantity)
        buyout_percent = _percent(sales_quantity, denominator)

    clean_profit = snapshot.get('clean_profit')
    taxes = snapshot.get('taxes')
    cogs = snapshot.get('cogs')
    clean_profit = round(_number(clean_profit), 2) if clean_profit is not None else None
    taxes = round(_number(taxes), 2) if taxes is not None else None
    cogs = round(_number(cogs), 2) if cogs is not None else None

    metrics = {
        'orders_amount': round(_number(orders.get('amount')), 2) if orders.get('amount') is not None else None,
        'orders_quantity': int(_number(orders.get('quantity'))) if orders.get('quantity') is not None else None,
        'sales_amount': round(sales_amount, 2),
        'sales_quantity': int(round(sales_quantity)),
        'clean_profit': clean_profit,
        'margin': _percent(clean_profit, realization) if clean_profit is not None else None,
        'returns_amount': round(return_realization, 2),
        'returns_quantity': int(round(return_quantity)),
        'refusals_returns_quantity': (
            int(round(_number(refusal_return_quantity))) if refusal_return_quantity is not None else None
        ),
        'buyout_percent': buyout_percent,
        'logistics': round(logistics, 2),
        'logistics_share': _percent(logistics, realization),
        'nominal_commission': round(nominal_commission, 2),
        'nominal_commission_share': _percent(nominal_commission, realization),
        'roi': _percent(clean_profit, cogs) if clean_profit is not None and cogs else None,
        'average_profit': _average(clean_profit, sales_quantity) if clean_profit is not None else None,
        'taxes': taxes,
        'taxes_share': _percent(taxes, realization) if taxes is not None else None,
        'realization': round(realization, 2),
        'storage': round(storage, 2),
        'paid_acceptance': round(paid_acceptance, 2),
        'penalties': round(penalties, 2),
        'acquiring': round(acquiring, 2),
        'advertising': round(advertising, 2),
        'discount_points': round(discount_points, 2),
        'compensations': round(compensations, 2),
        'other_deductions': round(other_deductions, 2),
        'fbs_stock_quantity': (
            int(round(_number(snapshot.get('fbs_stock_quantity'))))
            if snapshot.get('fbs_stock_quantity') is not None else None
        ),
    }

    summary = {
        'price_before_spp': _average(realization, sales_quantity),
        'average_sale_price': _average(sales_amount, sales_quantity),
        'realization': round(realization, 2),
        'sales': round(sales_amount, 2),
        'to_transfer': None,
        'returns': round(return_realization, 2),
    }

    components = {
        'domestic_realization': round(domestic_realization - return_realization, 2),
        'marketplace_buyout_realization': round(buyout_gross, 2),
        'marketplace_buyout_sales': round(buyout_sales, 2),
        'revenue': round(revenue, 2),
        'partner_programs': round(partner_programs, 2),
        'marketplace_buyout_quantity': int(round(buyout_quantity)),
        'marketplace_buyout_commission': round(buyout_commission, 2),
        'nominal_commission_domestic': round(commission_domestic, 2),
        'order_promotion': round(order_promotion, 2),
        'storage_from_placement_report': placement_cost is not None,
        'storage_accrual_fallback': round(abs(by_bucket.get(STORAGE_BUCKET, 0.0)), 2),
        'returns_list_quantity': metrics['refusals_returns_quantity'],
    }

    warnings = []
    if snapshot.get('current_day_excluded'):
        warnings.append(f'Текущий день не включён в сравнение с TrueStats: расчёт по {snapshot.get("effective_to")}.')
    if snapshot.get('buyout_error'):
        warnings.append('Выкупы маркетплейсом не загружены. Ошибка Ozon: ' + str(snapshot.get('buyout_error')))
    if snapshot.get('placement_error'):
        warnings.append('Отчёт стоимости размещения не загружен: ' + str(snapshot.get('placement_error')))
    if snapshot.get('returns_error'):
        warnings.append('Возвраты/отказы для процента выкупа не загружены: ' + str(snapshot.get('returns_error')))
    if snapshot.get('fbs_stock_error'):
        warnings.append('FBS-остатки не загружены: ' + str(snapshot.get('fbs_stock_error')))
    if orders.get('errors'):
        warnings.append('Сверка заказов неполная: ' + '; '.join(str(x) for x in orders.get('errors')))
    if promotion_spend is None:
        warnings.append('Реклама включает «Продвижение с оплатой за заказ» из Seller API; прочая реклама потребует Promotion API.')
    if clean_profit is None or taxes is None or cogs is None:
        warnings.append('Чистая прибыль, ROI, Средняя прибыль и Налоги рассчитываются после заполнения себестоимости и налоговых настроек.')

    operation_types = []
    for item in by_type.values():
        category = item['bucket']
        if category == AD_BUCKET:
            category = 'Реклама: Продвижение с оплатой за заказ'
        elif category == OTHER_BUCKET and item['amount'] >= 0:
            category = 'Доход / не является удержанием'
        operation_types.append({
            'name': item['name'], 'count': item['count'],
            'amount': round(item['amount'], 2), 'truestats_metric': category,
        })
    operation_types.sort(key=lambda item: abs(item['amount']), reverse=True)

    product_rows = []
    for row in products.values():
        row['sales_quantity'] = int(round(row['sales_quantity']))
        row['realization'] = round(row['realization'], 2)
        row['discount_points'] = round(row.get('discount_points', 0.0), 2)
        row['sales_amount'] = round(row['realization'] - row['discount_points'], 2)
        product_rows.append(dict(row))
    product_rows.sort(key=lambda row: abs(row['realization']), reverse=True)

    return {
        'at': snapshot.get('at'), 'since': snapshot.get('since'), 'to': snapshot.get('to'),
        'effective_to': snapshot.get('effective_to') or snapshot.get('to'),
        'metrics': metrics, 'summary': summary, 'components': components,
        'operation_types': operation_types, 'products': product_rows, 'warnings': warnings,
        'methodology': 'Метрики рассчитаны по инструкции TrueStats и текущему Ozon Seller API.',
    }
