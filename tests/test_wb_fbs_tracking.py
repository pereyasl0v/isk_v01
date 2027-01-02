import unittest
from unittest.mock import Mock
from backend.wb_fbs_tracking import active_orders, stages, start_day


class FbsTrackingTest(unittest.TestCase):
    def test_match_by_rid_exclude_terminal_and_fbw(self):
        names=['sorted','ready_for_pickup','waiting','sold','canceled_by_client','unknown','sorted','sorted']
        tasks=[dict(id=i,rid=str(i)) for i in range(len(names))]
        fetch=Mock(side_effect=[dict(orders=tasks,next=8),dict(orders=[]),
            dict(orders=[dict(id=i,wbStatus=name,supplierStatus='complete') for i,name in enumerate(names)])])
        tracking=stages(fetch,start_day())
        rows=[dict(id=str(i),sku='42',date='2027-01-02',model='FBW' if i==6 else 'FBS',
                   status='sold' if i==7 else 'ordered') for i in range(len(names))]
        result=active_orders(dict(history_orders=rows+rows),tracking,'2027-01-01')
        self.assertEqual(result['42'],dict(accepted=1,pickup=1,pending=1,unknown=1))

    def test_no_permission_does_not_invent_transit(self):
        row=dict(id='a',sku=3,date='2027-01-01',model='FBS')
        data=dict(history_orders=[row])
        self.assertEqual(active_orders(data,None,'2027-01-01')['3'],dict(unknown=1))
        self.assertFalse(active_orders(data,None,'2027-01-02'))
        self.assertIsNone(active_orders({},None,'2027-01-01'))
