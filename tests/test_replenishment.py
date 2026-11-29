import tempfile
import unittest
from pathlib import Path
from backend.replenishment import calculate, first_stock_days
from backend.storage import Store
from backend.ozon import Ozon

def row(sku,w,n):
 return {'sku':sku,'warehouse_id':w,'warehouse_name':f'Склад {w}',
         'available_stock_count':n,'name':f'Товар {sku}','offer_id':str(sku)}
def posting(number,warehouse,units,status='delivered',sku=10,day='2026-10-05'):
 return {'number':number,'warehouse_id':warehouse,'warehouse_name':f'Склад {warehouse}',
         'created_at':f'{day}T12:00:00+03:00','status':status,
         'products':[{'sku':sku,'quantity':units}]}
def sample():
 inv={'at':'2026-10-10T12:00:00+03:00','products':[{'sku':10,'name':'Товар','offer_id':'A'}],
 'stocks':[{'sku':10,'warehouse_id':1},{'sku':10,'warehouse_id':2}],
 'analytics':[row(10,1,20),row(10,2,70)]}
 h={'since':'2026-06-01T00:00:00+03:00','to':'2026-10-10T12:00:00+03:00',
 'warehouse_attribution':True,'postings':[
  posting('before-window',1,1,day='2026-06-10'),
  posting('a',1,5,day='2026-10-04'),posting('b',1,5,day='2026-10-06'),
  posting('c',1,4,day='2026-10-08'),posting('d',2,3,day='2026-10-04'),
  posting('e',2,2,day='2026-10-06'),posting('f',2,2,day='2026-10-08')]}
 return inv,h
class ReplenishmentTests(unittest.TestCase):
 def test_two_warehouse_rates_and_pooled(self):
  i,h=sample();p=calculate(i,h,7)['items'][0]
  self.assertEqual([w['rate'] for w in p['warehouses']],[2,1])
  self.assertEqual([w['days_left'] for w in p['warehouses']],[10,70])
  self.assertEqual(p['total']['rate'],3)
  self.assertEqual(p['total']['days_left'],30)
 def test_zero_stock_visible(self):
  i,h=sample();i['analytics'][0]['available_stock_count']=0
  p=calculate(i,h,7)['items'][0]
  self.assertEqual(len(p['warehouses']),2)
  self.assertEqual(next(w for w in p['warehouses'] if w['warehouse_id']=='1')['state'],'empty')
  self.assertIsNone(next(w for w in p['warehouses'] if w['warehouse_id']=='1')['ends_at'])
 def test_warehouses_of_other_skus_are_not_added(self):
  i,h=sample();i['analytics'].append(row(20,3,5))
  p=next(p for p in calculate(i,h,7)['items'] if p['sku']=='10')
  self.assertEqual({w['warehouse_id'] for w in p['warehouses']},{'1','2'})
  self.assertEqual(p['unmatched_stock_warehouses'],0)
 def test_unassigned_orders_block_local_not_global(self):
  i,h=sample();h['postings'].append(posting('unassigned',None,7,day='2026-10-09'))
  p=calculate(i,h,7)['items'][0]
  self.assertIsNone(p['warehouses'][0]['rate'])
  self.assertEqual(p['total']['rate'],4)
  self.assertEqual(p['missing_warehouse_units'],7)
 def test_sparse_sales_use_the_selected_interval_exactly(self):
  i,h=sample()
  h['postings']=[posting('only-sale',1,1,day='2026-10-05')]
  for days in (30,60,90):
   p=calculate(i,h,days,{'10':'2026-06-10'})['items'][0]
   w=next(w for w in p['warehouses'] if w['warehouse_id']=='1')
   self.assertEqual(w['analysis_days'],days)
   self.assertEqual(w['orders'],1)
   self.assertAlmostEqual(w['rate'],1/days)
   self.assertEqual(p['total']['analysis_days'],days)
   self.assertAlmostEqual(p['total']['rate'],1/days)

 def test_short_history_with_one_order_does_not_extrapolate(self):
  i,h=sample()
  h['since']='2026-10-03T00:00:00+03:00'
  h['postings']=[posting('only-sale',1,1,day='2026-10-05')]
  p=calculate(i,h,30)['items'][0]
  w=next(w for w in p['warehouses'] if w['warehouse_id']=='1')
  self.assertEqual(w['analysis_days'],5)
  self.assertEqual(w['orders'],1)
  self.assertIsNone(w['rate'])
  self.assertEqual(w['state'],'unknown_rate')

 def test_first_stock_index_reuses_snapshots_and_handles_older_imports(self):
  with tempfile.TemporaryDirectory() as directory:
   store=Store(Path(directory)/'test.sqlite3')
   def save(client,at,available):
    store.save(client,'inventory',{'at':at,'analytics':[row(10,1,available)]})
   save('a','2026-09-01T10:00:00Z',0)
   save('a','2026-11-24T21:05:00Z',3)
   save('b','2026-09-01T10:00:00Z',2)
   self.assertEqual(first_stock_days(store,'a'),{'10':'2026-11-25'})
   self.assertEqual(first_stock_days(store,'b'),{'10':'2026-09-01'})
   self.assertEqual(first_stock_days(store,'a'),{'10':'2026-11-25'})
   save('a','2026-11-20T10:00:00Z',1)
   self.assertEqual(first_stock_days(store,'a'),{'10':'2026-11-20'})

 def test_new_sku_uses_trading_days_and_keeps_planning_horizon(self):
  i,h=sample()
  h['postings']=[
   posting('first',1,2,day='2026-10-06'),posting('next',2,4,day='2026-10-08'),
   posting('today',1,42,day='2026-10-10'),
   posting('fbs',2,70,day='2026-09-01') | {'scheme':'FBS'},
   posting('other',1,1,sku=20,day='2026-06-01')]
  for window in (30,60,90):
   for stock_days,days,basis in (({},4,'order'),({'10':'2026-10-05'},5,'stock')):
    result=calculate(i,h,window,stock_days)
    item=next(row for row in result['items'] if row['sku']=='10')
    self.assertEqual(result['window'],window)
    self.assertEqual(item['analysis_basis'],basis)
    self.assertEqual(item['total']['analysis_days'],days)
    self.assertEqual(item['total']['rate'],6/days)
    for w in item['warehouses']:
     self.assertEqual(w['analysis_days'],days)
     self.assertEqual(w['rate'],w['units']/days)

 def test_cancelled_order_establishes_availability_without_counting_units(self):
  i,h=sample()
  h['postings']=[posting('cancel',1,4,'cancelled',day='2026-10-02'),
                 posting('sale',2,2,day='2026-10-08')]
  item=calculate(i,h,90)['items'][0]
  self.assertEqual(item['analysis_start'],'2026-10-02')
  self.assertEqual(item['total']['rate'],2/8)

 def test_new_listing_with_history_covering_its_lifetime(self):
  i,h=sample()
  h['since']='2026-10-03T00:00:00+03:00'
  i['products'][0]['created_at']='2026-10-05T12:00:00+03:00'
  h['postings']=[posting('sale',1,4,day='2026-10-06')]
  self.assertEqual(calculate(i,h,90)['items'][0]['total']['rate'],1)

 def test_first_observation_today_has_no_completed_day(self):
  i,h=sample()
  h['postings']=[posting('new',1,6,day='2026-10-10')]
  item=calculate(i,h,90)['items'][0]
  self.assertEqual(item['total']['analysis_days'],0)
  self.assertIsNone(item['total']['rate'])

 def test_legacy_history_requires_reload(self):
  i,h=sample();h.pop('warehouse_attribution')
  r=calculate(i,h,7)
  self.assertTrue(r['warnings'])
  self.assertEqual(r['items'][0]['warehouses'][0]['state'],'unknown_rate')
 def test_fbs_postings_do_not_reduce_fbo_stock_forecast(self):
  i,h=sample()
  h['postings'].append(posting('fbs-order',1,70,'delivered') | {'scheme':'FBS'})
  p=calculate(i,h,7)['items'][0]
  self.assertEqual(p['total']['rate'],3)
  self.assertEqual([w['rate'] for w in p['warehouses']],[2,1])
 def test_cancelled_and_duplicates_not_counted(self):
  i,h=sample();h['postings']+=[posting('cancelled',1,100,'cancelled'),posting('a',1,14)]
  self.assertEqual(calculate(i,h,7)['items'][0]['total']['rate'],3)
 def test_no_orders_not_infinite_or_zero_days(self):
  i,h=sample();h['postings']=[]
  p=calculate(i,h,7,{'10':'2026-06-10'})['items'][0]
  self.assertEqual(p['total']['state'],'no_orders')
  self.assertIsNone(p['total']['days_left'])
 def test_insufficient_history(self):
  i,h=sample();h['since']='2026-10-03T12:00:00+03:00'
  p=calculate(i,h,7)
  self.assertFalse(p['enough']);self.assertIsNone(p['items'][0]['total']['rate'])
 def test_missing_warehouse_does_not_erase_analytics_total(self):
  i,h=sample();i['analytics'].pop()
  p=calculate(i,h,7)['items'][0]
  self.assertEqual(p['total']['available'],20)
  self.assertEqual(p['unmatched_stock_warehouses'],1)
  missing=next(w for w in p['warehouses'] if w['warehouse_id']=='2')
  self.assertEqual(missing['state'],'unknown_stock')
 def test_screenshot_regression_226_units_six_per_day(self):
  i,h=sample();i['analytics']=[row(10,1,226)]
  h['postings']=[
   posting('x1',1,28,day='2026-10-01'),
   posting('x2',1,28,day='2026-10-05'),
   posting('x3',1,28,day='2026-10-08')]
  p=calculate(i,h,14,{'10':'2026-06-10'})['items'][0]
  self.assertEqual(p['total']['available'],226)
  self.assertEqual(p['total']['rate'],6)
  self.assertAlmostEqual(p['total']['days_left'],226/6)
 def test_no_analytics_rows_still_unknown(self):
  i,h=sample();i['analytics']=[]
  self.assertEqual(calculate(i,h,7)['items'][0]['total']['state'],'unknown_stock')
 def test_date_calculation(self):
  i,h=sample();p=calculate(i,h,7)['items'][0]
  self.assertEqual(p['total']['ends_at'],'2026-11-09T12:00:00+03:00')
 def test_warehouse_extracted_from_api(self):
  def fake(path,body):
   self.assertTrue(body['with']['analytics_data'])
   return {'has_next':False,'postings':[{'posting_number':'n','status':'delivered',
    'created_at':'2026-10-01T12:00:00Z','analytics_data':{'warehouse_id':123,'warehouse_name':'ОМСК','city':'secret'},
    'products':[{'sku':10,'quantity':1}]}]}
  h=Ozon('1','fake',transport=fake).postings(30,lambda _:None)
  self.assertTrue(h['warehouse_attribution'])
  self.assertEqual(h['postings'][0]['warehouse_id'],'123')
  self.assertNotIn('city',h['postings'][0])
