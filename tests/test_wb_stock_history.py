import os
import tempfile
import unittest
from unittest.mock import Mock
from backend.wb_stock_history import point,compare,history,PAGE
from backend.wb_fbs_tracking import stages,start_day
from backend.storage import Store


def snap(statuses, count=10):
    return {'rows':[dict(nmId=1,model='FBW',quantity=3,to_client=count,from_client=2),
                    dict(nmId=1,model='FBS',quantity=40,to_client=20)],
            'fbs_stages':statuses,'fbs_articles':{'a':'1','b':'1','c':'1','d':'2'}}


class HistoryTest(unittest.TestCase):
    def test_crossings_and_unknowns(self):
        old=point(snap(dict(a='pending',b='accepted',d='pending')),'1',{})
        now=point(snap(dict(a='accepted',b='closed',c='pickup',d='accepted'),11),'1',{})
        row=compare(now,old)
        self.assertEqual((row['received'],row['firstSeen'],row['closed'],row['accepted']),(1,1,1,2))
        self.assertEqual((row['delta']['toBuyer'],row['seller'],row['available']),(1,40,3))
        self.assertIsNone(compare(now,point(snap(None),'1',{}))['received'])
        self.assertEqual(compare(now,now)['received'],0)
        self.assertIsNone(compare(point(snap({'unknown':'accepted'}),'1',{}),old)['accepted'])

    def test_history_page_boundary_and_scope(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Store(os.path.join(folder,'db'),os.urandom(32))
            for i in range(PAGE+1):
                store.save('wb:a','wb_stocks',snap({},i))
            store.save('wb:b','wb_stocks',snap({},200))
            data=history(store,'wb:a','1')
            self.assertEqual(len(data['rows']),PAGE)
            self.assertEqual(data['rows'][-1]['delta']['toBuyer'],1)
            older=history(store,'wb:a','1',data['before'])
            self.assertEqual(len(older['rows']),1)
            self.assertIsNone(older['rows'][0]['delta']['toBuyer'])
            self.assertIsNone(older['before'])

    def test_article_mapping(self):
        fetch=Mock(side_effect=[dict(orders=[dict(id=1,nmId=45,rid='r')],next=1),
            dict(orders=[]),dict(orders=[dict(id=1,wbStatus='sorted')])])
        articles={}
        self.assertEqual(stages(fetch,start_day(),articles),{'r':'accepted'})
        self.assertEqual(articles,{'r':'45'})
