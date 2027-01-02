import unittest
from unittest.mock import Mock
from backend.catalog_movement import movement, movement_index, wb_pending
from backend.wb_analytics import AnalyticsClient
from backend.wildberries import WildberriesApiError


class MovementTest(unittest.TestCase):
    def test_supply_statuses_and_partial_acceptance(self):
        fetch = Mock(side_effect=[
            [dict(statusID=s, supplyID=s, preorderID=12) for s in range(1,7)]
            + [dict(statusID=4, supplyID=88, preorderID=0)],
            [dict(nmID=5,quantity=10,acceptedQuantity=6),
             dict(nmID=6,quantity=3,acceptedQuantity=4)],
            [dict(nmID=5,quantity=2)]])
        self.assertEqual(wb_pending(fetch),{'5':6,'6':0})
        self.assertEqual(fetch.call_count,3)
        self.assertEqual(fetch.call_args_list[0].kwargs['body'],{'statusIDs':[4,6]})

    def test_fbs_not_counted(self):
        rows=[dict(nmId=1,model=m,to_client=3,from_client=2) for m in ['FBW','FBS','FBW']]
        self.assertEqual(movement(movement_index(rows,True)['1'],True,'1',{}),
                         dict(toBuyer=6,fromBuyer=4,transit=0))

    def test_ozon_by_sku(self):
        rows=[dict(sku=n,outbound_pending_delivery=2,return_from_customer_stock_count=0,
                   transit_stock_count=3,requested_stock_count=80) for n in [1,2,1]]
        self.assertEqual(movement(movement_index(rows,False)['1'],False,'1',None),
                         dict(toBuyer=4,fromBuyer=0,transit=6))
        del rows[0]['outbound_pending_delivery']
        self.assertIsNone(movement(movement_index(rows,False)['1'],False,'1',None)['toBuyer'])

    def test_unavailable_supplies_do_not_erase_stock(self):
        api=AnalyticsClient('test')
        api.fetch=Mock(side_effect=[{'data':{'items':[dict(nmId=2,chrtId=1,quantity=12)]}},
                                    {'data':{'items':[]}},WildberriesApiError('No access')])
        api.stock_products=Mock(return_value={})
        api.product_cards=Mock(return_value=[])
        snapshot=api.stocks()
        self.assertEqual(snapshot['rows'][0]['quantity'],12)
        self.assertIsNone(snapshot['pending_fbw'])
        self.assertEqual(movement(snapshot['rows'],True,'2',None),
                         dict(toBuyer=None,fromBuyer=None,transit=None))
