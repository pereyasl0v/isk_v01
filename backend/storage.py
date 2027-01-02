import json
import os
import sqlite3
import time
import uuid
import unicodedata
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from .security import encrypt_payload, decrypt_payload


class Store:
    def __init__(self,path,encryption_key=None):
        self.path=str(path)
        self.encryption_key=encryption_key
        parent=os.path.dirname(self.path)
        if parent:
            os.makedirs(parent,mode=0o700,exist_ok=True)
            try: os.chmod(parent,0o700)
            except OSError: pass
        with self.db() as c:
            c.execute('''CREATE TABLE IF NOT EXISTS fifo_overrides (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, scope TEXT NOT NULL, code TEXT NOT NULL,
                start TEXT NOT NULL, end TEXT NOT NULL, cents INTEGER NOT NULL,
                UNIQUE(user_id,scope,code,start))''')
            c.execute('''CREATE TABLE IF NOT EXISTS first_sales (
                user_id TEXT NOT NULL, scope TEXT NOT NULL, day TEXT NOT NULL,
                PRIMARY KEY(user_id,scope))''')
            c.execute('''CREATE TABLE IF NOT EXISTS snapshots (
                id INTEGER PRIMARY KEY, client TEXT NOT NULL, kind TEXT NOT NULL,
                at TEXT NOT NULL, payload TEXT NOT NULL)''')
            c.execute('''CREATE TABLE IF NOT EXISTS ozon_delivery_events (
                client TEXT NOT NULL, event_id TEXT NOT NULL,
                posting_number TEXT NOT NULL, delivered_at TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY(client,event_id))''')
            c.execute('CREATE INDEX IF NOT EXISTS ozon_delivery_by_client ON ozon_delivery_events(client,delivered_at)')
            if 'products_payload' not in {
                row[1] for row in c.execute('PRAGMA table_info(ozon_delivery_events)').fetchall()
            }:
                c.execute('ALTER TABLE ozon_delivery_events ADD COLUMN products_payload TEXT')
            c.execute('CREATE INDEX IF NOT EXISTS snapshot_lookup ON snapshots(client,kind,id)')
            c.execute('CREATE INDEX IF NOT EXISTS snapshot_time_lookup ON snapshots(client,kind,at)')
            c.execute('''CREATE TABLE IF NOT EXISTS api_cache (
                client TEXT NOT NULL,
                namespace TEXT NOT NULL,
                cache_key TEXT NOT NULL,
                updated_at REAL NOT NULL,
                payload TEXT NOT NULL,
                PRIMARY KEY(client,namespace,cache_key))''')
            c.execute('CREATE INDEX IF NOT EXISTS api_cache_updated ON api_cache(updated_at)')
            c.execute('''CREATE TABLE IF NOT EXISTS digitization_periods (
                client TEXT NOT NULL,
                date_from TEXT NOT NULL,
                date_to TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                payload TEXT NOT NULL,
                PRIMARY KEY(client,date_from,date_to))''')
            c.execute('CREATE INDEX IF NOT EXISTS digitization_period_updated ON digitization_periods(client,updated_at)')
            c.execute('''CREATE TABLE IF NOT EXISTS digitization_days (
                client TEXT NOT NULL,
                day TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                payload TEXT NOT NULL,
                PRIMARY KEY(client,day))''')
            c.execute('CREATE INDEX IF NOT EXISTS digitization_day_updated ON digitization_days(client,updated_at)')
            c.execute('''CREATE TABLE IF NOT EXISTS digitization_morning_attempts (
                client TEXT NOT NULL,
                day TEXT NOT NULL,
                PRIMARY KEY(client,day))''')
            c.execute("""CREATE TABLE IF NOT EXISTS digitization_month_reconciliations (
                client TEXT NOT NULL, month TEXT NOT NULL,
                attempted_on TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY(client,month))""")
            # API cache is only an acceleration layer. Daily digitization facts are
            # the durable local analytical source and are intentionally not purged.
            c.execute('DELETE FROM api_cache WHERE updated_at < ?', (time.time()-370*86400,))
            c.execute('''CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
                password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','user')),
                is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)''')
            c.execute('''CREATE TABLE IF NOT EXISTS operating_expenses (
                user_id TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY(user_id,id),
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)''')
            c.execute("""CREATE TABLE IF NOT EXISTS expense_documents (
                user_id TEXT NOT NULL, expense_id TEXT NOT NULL, id TEXT NOT NULL,
                filename TEXT NOT NULL, byte_size INTEGER NOT NULL, added_at TEXT NOT NULL,
                sha256 TEXT NOT NULL, ciphertext BLOB NOT NULL,
                PRIMARY KEY(user_id,expense_id,id),
                FOREIGN KEY(user_id,expense_id) REFERENCES operating_expenses(user_id,id)
                    ON DELETE CASCADE)""")
            c.execute('''CREATE TABLE IF NOT EXISTS auth_sessions (
                token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL,
                created_at REAL NOT NULL, last_seen REAL NOT NULL, expires_at REAL NOT NULL,
                active_account_id TEXT,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)''')
            c.execute('CREATE INDEX IF NOT EXISTS auth_session_user ON auth_sessions(user_id)')
            c.execute('''CREATE TABLE IF NOT EXISTS ozon_accounts (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_id TEXT NOT NULL,
                api_key_ciphertext TEXT, roles_json TEXT NOT NULL DEFAULT '{}',
                connected INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL, UNIQUE(user_id,client_id),
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)''')
            c.execute('CREATE INDEX IF NOT EXISTS ozon_account_user ON ozon_accounts(user_id,connected)')
            c.execute('''CREATE TABLE IF NOT EXISTS wb_accounts (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_id TEXT NOT NULL,
                api_token_ciphertext TEXT, connected INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                UNIQUE(user_id,client_id),
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)''')
            c.execute('CREATE INDEX IF NOT EXISTS wb_account_user ON wb_accounts(user_id,connected)')
            if 'seller_sid' not in {row[1] for row in c.execute('PRAGMA table_info(wb_accounts)')}:
                c.execute('ALTER TABLE wb_accounts ADD COLUMN seller_sid TEXT')
            c.execute('CREATE UNIQUE INDEX IF NOT EXISTS wb_account_seller_sid ON wb_accounts(user_id,seller_sid)')
            c.execute('''CREATE TABLE IF NOT EXISTS wb_slot_watches (
                id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL,
                target_date TEXT NOT NULL, warehouse_id INTEGER NOT NULL, warehouse_name TEXT NOT NULL,
                box_type_id INTEGER NOT NULL, box_type_name TEXT NOT NULL,
                checked_at TEXT, found_at TEXT, coefficient INTEGER, error TEXT,
                UNIQUE(account_id,target_date,warehouse_id,box_type_id),
                FOREIGN KEY(account_id) REFERENCES wb_accounts(id) ON DELETE CASCADE)''')
            c.execute("""CREATE TABLE IF NOT EXISTS digitization_product_costs (
                account_id TEXT NOT NULL, sku TEXT NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY(account_id,sku),
                FOREIGN KEY(account_id) REFERENCES ozon_accounts(id) ON DELETE CASCADE)""")
            c.execute("""CREATE TABLE IF NOT EXISTS wb_finance_inputs (
                account_id TEXT NOT NULL, input_key TEXT NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY(account_id,input_key),
                FOREIGN KEY(account_id) REFERENCES wb_accounts(id) ON DELETE CASCADE)""")
            c.execute("""CREATE TABLE IF NOT EXISTS wb_api_limits (
                account_id TEXT NOT NULL, endpoint TEXT NOT NULL, next_at REAL NOT NULL,
                PRIMARY KEY(account_id,endpoint))""")
            c.execute('''CREATE TABLE IF NOT EXISTS costing_workspaces (
                user_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL, payload TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)''')
            c.execute('''CREATE TABLE IF NOT EXISTS barcode_labels (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, product_name TEXT NOT NULL,
                search_name TEXT NOT NULL, barcode_code TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL, payload TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)''')
            c.execute('CREATE INDEX IF NOT EXISTS barcode_labels_search ON barcode_labels(user_id,search_name,updated_at)')
            c.execute('''CREATE TABLE IF NOT EXISTS preliminary_cost_calculations (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
                search_name TEXT NOT NULL, created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL, payload TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)''')
            c.execute('CREATE INDEX IF NOT EXISTS preliminary_cost_search ON preliminary_cost_calculations(user_id,search_name,updated_at)')
            c.execute("""CREATE TABLE IF NOT EXISTS purchase_shipments (
                id TEXT NOT NULL, user_id TEXT NOT NULL, calculation_id TEXT NOT NULL,
                name TEXT NOT NULL, created_at TEXT NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY(user_id,id),
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)""")
            c.execute("CREATE INDEX IF NOT EXISTS purchase_shipments_calc ON purchase_shipments(user_id,calculation_id)")
            c.execute("CREATE INDEX IF NOT EXISTS purchase_shipments_date ON purchase_shipments(user_id,created_at,id)")
            c.execute("""CREATE TABLE IF NOT EXISTS purchase_shipment_documents (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, shipment_id TEXT NOT NULL,
                filename TEXT NOT NULL, byte_size INTEGER NOT NULL, added_at TEXT NOT NULL,
                ciphertext BLOB NOT NULL,
                FOREIGN KEY(user_id,shipment_id) REFERENCES purchase_shipments(user_id,id)
                    ON DELETE CASCADE)""")
            c.execute("CREATE INDEX IF NOT EXISTS purchase_shipment_documents_scope ON purchase_shipment_documents(user_id,shipment_id,added_at)")
            c.execute('''CREATE TABLE IF NOT EXISTS auth_login_attempts (
                ip TEXT NOT NULL, username TEXT NOT NULL, window_started REAL NOT NULL,
                failed_count INTEGER NOT NULL, locked_until REAL NOT NULL DEFAULT 0,
                PRIMARY KEY(ip,username))''')
            c.execute('''CREATE TABLE IF NOT EXISTS legacy_data_migrations (
                client_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, migrated_at TEXT NOT NULL)''')
            c.execute('''CREATE TABLE IF NOT EXISTS legacy_database_imports (
                account_id TEXT PRIMARY KEY, source_client_id TEXT NOT NULL,
                source_sha256 TEXT NOT NULL UNIQUE, imported_at TEXT NOT NULL,
                counts_json TEXT NOT NULL,
                FOREIGN KEY(account_id) REFERENCES ozon_accounts(id) ON DELETE CASCADE)''')
            c.execute('''CREATE TABLE IF NOT EXISTS catalog_links (
                user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                revision INTEGER NOT NULL, payload TEXT NOT NULL)''')
            c.execute('''CREATE TABLE IF NOT EXISTS product_notes (
                client TEXT NOT NULL, product_id TEXT NOT NULL,
                payload TEXT NOT NULL, updated_at TEXT NOT NULL,
                PRIMARY KEY(client,product_id))''')
            c.execute('''CREATE TABLE IF NOT EXISTS product_documents (
                id TEXT PRIMARY KEY, client TEXT NOT NULL,
                product_id TEXT NOT NULL, filename TEXT NOT NULL,
                byte_size INTEGER NOT NULL, added_at TEXT NOT NULL,
                ciphertext BLOB NOT NULL)''')
            c.execute('CREATE INDEX IF NOT EXISTS product_documents_scope ON product_documents(client,product_id,added_at)')
            self._migrate_digitization_periods(c)
        try: os.chmod(self.path,0o600)
        except OSError: pass

    def _encode_payload(self,data):
        return encrypt_payload(data,self.encryption_key)

    def _decode_payload(self,value):
        return decrypt_payload(value,self.encryption_key)

    def digitization_product_costs(self,account_id):
        with self.db() as c:
            rows=c.execute(
                "SELECT sku,payload FROM digitization_product_costs WHERE account_id=?",
                (account_id,),
            ).fetchall()
        return {sku:self._decode_payload(payload) for sku,payload in rows}

    def save_digitization_product_cost(self,account_id,sku,cost):
        with self.db() as c:
            c.execute("BEGIN IMMEDIATE")
            row=c.execute(
                "SELECT payload FROM digitization_product_costs WHERE account_id=? AND sku=?",
                (account_id,sku),
            ).fetchone()
            data=self._decode_payload(row[0]) if row else {}
            data["cost"]=cost
            c.execute(
                """INSERT INTO digitization_product_costs(account_id,sku,payload) VALUES(?,?,?)
                   ON CONFLICT(account_id,sku) DO UPDATE SET payload=excluded.payload""",
                (account_id,sku,self._encode_payload(data)),
            )
        return data

    def import_digitization_product_costs(self,account_id,rows):
        with self.db() as c:
            c.executemany(
                """INSERT INTO digitization_product_costs(account_id,sku,payload) VALUES(?,?,?)
                   ON CONFLICT(account_id,sku) DO NOTHING""",
                ((account_id,sku,self._encode_payload(data)) for sku,data in rows.items()),
            )

    def wb_finance_inputs(self,account_id):
        with self.db() as c:
            rows=c.execute("SELECT input_key,payload FROM wb_finance_inputs WHERE account_id=?",
                           (account_id,)).fetchall()
        result={'costs':{},'expenses':{},'tax_rate':6}
        for key,payload in rows:
            value=self._decode_payload(payload)
            if key=='tax_rate': result[key]=value
            elif key.startswith('cost:'): result['costs'][key[5:]]=value
            elif key.startswith('expense:'): result['expenses'][key[8:]]=value
        return result

    def save_wb_finance_input(self,account_id,key,value):
        with self.db() as c:
            c.execute("""INSERT INTO wb_finance_inputs(account_id,input_key,payload) VALUES(?,?,?)
                         ON CONFLICT(account_id,input_key) DO UPDATE SET payload=excluded.payload""",
                      (account_id,key,self._encode_payload(value)))
        return value

    def import_wb_finance_inputs(self,account_id,values):
        with self.db() as c:
            c.executemany("""INSERT INTO wb_finance_inputs(account_id,input_key,payload) VALUES(?,?,?)
                             ON CONFLICT(account_id,input_key) DO NOTHING""",
                          [(account_id,key,self._encode_payload(value)) for key,value in values.items()])

    def reserve_wb_request(self,account_id,endpoint,interval):
        now=time.time()
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            row=c.execute('SELECT next_at FROM wb_api_limits WHERE account_id=? AND endpoint=?',
                          (account_id,endpoint)).fetchone()
            at=max(now,row[0] if row else now)
            c.execute("""INSERT INTO wb_api_limits VALUES(?,?,?) ON CONFLICT(account_id,endpoint)
                         DO UPDATE SET next_at=excluded.next_at""",(account_id,endpoint,at+interval))
        return max(0,at-now)

    def postpone_wb_request(self,account_id,endpoint,seconds):
        with self.db() as c:
            c.execute("""INSERT INTO wb_api_limits VALUES(?,?,?) ON CONFLICT(account_id,endpoint)
                         DO UPDATE SET next_at=MAX(next_at,excluded.next_at)""",
                      (account_id,endpoint,time.time()+seconds))

    def claim_wb_finance_morning(self,account_id,on):
        with self.db() as c:
            return c.execute("INSERT OR IGNORE INTO digitization_morning_attempts(client,day) VALUES(?,?)",
                             ('wb-finance:'+account_id,str(on))).rowcount==1

    def connected_wb_accounts(self):
        with self.db() as c:
            rows=c.execute("""SELECT a.id,a.user_id,a.api_token_ciphertext FROM wb_accounts a JOIN users u ON u.id=a.user_id
                             WHERE a.connected=1 AND a.api_token_ciphertext IS NOT NULL AND u.is_active=1""").fetchall()
        return [dict(zip(('id','user_id','api_token_ciphertext'),row)) for row in rows]

    def create_user(self,username,password_hash,role='user'):
        user_id=uuid.uuid4().hex
        created=datetime.now(timezone.utc).isoformat()
        with self.db() as c:
            c.execute('INSERT INTO users(id,username,password_hash,role,is_active,created_at) VALUES (?,?,?,?,1,?)',
                      (user_id,username,password_hash,role,created))
        return self.get_user_by_id(user_id)

    def get_user_by_username(self,username):
        with self.db() as c:
            row=c.execute('SELECT id,username,password_hash,role,is_active,created_at FROM users WHERE username=? COLLATE NOCASE',
                          (str(username),)).fetchone()
        return self._user_row(row)

    def get_user_by_id(self,user_id):
        with self.db() as c:
            row=c.execute('SELECT id,username,password_hash,role,is_active,created_at FROM users WHERE id=?',
                          (str(user_id),)).fetchone()
        return self._user_row(row)

    @staticmethod
    def _user_row(row):
        if not row:return None
        return {'id':row[0],'username':row[1],'password_hash':row[2],'role':row[3],
                'is_active':bool(row[4]),'created_at':row[5]}

    def count_users(self):
        with self.db() as c:return int(c.execute('SELECT COUNT(*) FROM users').fetchone()[0])

    def count_active_admins(self):
        with self.db() as c:return int(c.execute("SELECT COUNT(*) FROM users WHERE role='admin' AND is_active=1").fetchone()[0])

    def list_users(self):
        with self.db() as c:
            rows=c.execute('SELECT id,username,role,is_active,created_at FROM users ORDER BY created_at,id').fetchall()
        return [{'id':r[0],'username':r[1],'role':r[2],'is_active':bool(r[3]),'created_at':r[4]} for r in rows]

    def set_user_active(self,user_id,active):
        with self.db() as c:
            row=c.execute('SELECT role,is_active FROM users WHERE id=?',(str(user_id),)).fetchone()
            if not row:return False
            if row[0]=='admin' and row[1] and not active:
                admins=c.execute("SELECT COUNT(*) FROM users WHERE role='admin' AND is_active=1").fetchone()[0]
                if admins<=1:raise ValueError('Нельзя отключить последнего администратора.')
            c.execute('UPDATE users SET is_active=? WHERE id=?',(1 if active else 0,str(user_id)))
            if not active:c.execute('DELETE FROM auth_sessions WHERE user_id=?',(str(user_id),))
        return True

    def create_auth_session(self,token_hash,user_id,active_account_id,ttl_seconds):
        now=time.time()
        with self.db() as c:
            c.execute('''INSERT INTO auth_sessions(token_hash,user_id,created_at,last_seen,expires_at,active_account_id)
                         VALUES (?,?,?,?,?,?)''',
                      (token_hash,str(user_id),now,now,now+int(ttl_seconds),active_account_id))

    def get_auth_session(self,token_hash):
        now=time.time()
        with self.db() as c:
            row=c.execute('''SELECT s.user_id,s.created_at,s.last_seen,s.expires_at,s.active_account_id,
                                    u.username,u.role,u.is_active
                             FROM auth_sessions s JOIN users u ON u.id=s.user_id
                             WHERE s.token_hash=?''',(str(token_hash),)).fetchone()
            if not row:return None
            if float(row[3])<=now or not bool(row[7]):
                c.execute('DELETE FROM auth_sessions WHERE token_hash=?',(str(token_hash),))
                return None
            c.execute('UPDATE auth_sessions SET last_seen=? WHERE token_hash=?',(now,str(token_hash)))
        return {'user_id':row[0],'created_at':row[1],'last_seen':now,'expires_at':row[3],
                'active_account_id':row[4],
                'user':{'id':row[0],'username':row[5],'role':row[6],'is_active':bool(row[7])}}

    def set_session_account(self,token_hash,user_id,account_id):
        with self.db() as c:
            if account_id is not None:
                owner=(str(account_id),str(user_id))
                exists=c.execute("""SELECT 1 FROM ozon_accounts WHERE id=? AND user_id=? AND connected=1
                                    UNION ALL
                                    SELECT 1 FROM wb_accounts WHERE id=? AND user_id=? AND connected=1""",
                                 (*owner,*owner)).fetchone()
                if not exists:return False
            c.execute('UPDATE auth_sessions SET active_account_id=? WHERE token_hash=? AND user_id=?',
                      (account_id,str(token_hash),str(user_id)))
            return c.total_changes>0

    def delete_auth_session(self,token_hash):
        with self.db() as c:c.execute('DELETE FROM auth_sessions WHERE token_hash=?',(str(token_hash),))

    def login_is_locked(self,ip,username,window_seconds=900):
        now=time.time()
        with self.db() as c:
            row=c.execute('SELECT window_started,failed_count,locked_until FROM auth_login_attempts WHERE ip=? AND username=?',
                          (str(ip),str(username).lower())).fetchone()
        if not row:return False
        return float(row[2])>now or (now-float(row[0])<window_seconds and int(row[1])>=8)

    def record_login_failure(self,ip,username,window_seconds=900):
        now=time.time()
        with self.db() as c:
            row=c.execute('SELECT window_started,failed_count FROM auth_login_attempts WHERE ip=? AND username=?',
                          (str(ip),str(username).lower())).fetchone()
            if not row or now-float(row[0])>=window_seconds:started,count=now,1
            else:started,count=float(row[0]),int(row[1])+1
            locked=now+window_seconds if count>=8 else 0
            c.execute('''INSERT INTO auth_login_attempts(ip,username,window_started,failed_count,locked_until)
                         VALUES (?,?,?,?,?) ON CONFLICT(ip,username) DO UPDATE SET
                         window_started=excluded.window_started,failed_count=excluded.failed_count,
                         locked_until=excluded.locked_until''',
                      (str(ip),str(username).lower(),started,count,locked))

    def clear_login_failures(self,ip,username):
        with self.db() as c:
            c.execute('DELETE FROM auth_login_attempts WHERE ip=? AND username=?',
                      (str(ip),str(username).lower()))

    def upsert_ozon_account(self,user_id,client_id,ciphertext,roles):
        now=datetime.now(timezone.utc).isoformat()
        roles_json=json.dumps(roles,ensure_ascii=False,separators=(',',':'))
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            if c.execute('SELECT 1 FROM ozon_accounts WHERE user_id=? AND connected=1 AND client_id<>?',
                         (str(user_id),str(client_id))).fetchone():
                raise ValueError('Можно подключить только один кабинет Ozon. Сначала удалите ключ текущего кабинета.')
            row=c.execute('SELECT id FROM ozon_accounts WHERE user_id=? AND client_id=?',
                          (str(user_id),str(client_id))).fetchone()
            if row:
                account_id=row[0]
                c.execute('''UPDATE ozon_accounts SET api_key_ciphertext=?,roles_json=?,connected=1,updated_at=?
                             WHERE id=? AND user_id=?''',
                          (ciphertext,roles_json,now,account_id,str(user_id)))
            else:
                account_id=uuid.uuid4().hex
                c.execute('''INSERT INTO ozon_accounts(id,user_id,client_id,api_key_ciphertext,roles_json,connected,created_at,updated_at)
                             VALUES (?,?,?,?,?,1,?,?)''',
                          (account_id,str(user_id),str(client_id),ciphertext,roles_json,now,now))
        return self.get_ozon_account(account_id,user_id)

    def get_ozon_account(self,account_id,user_id):
        with self.db() as c:
            row=c.execute('''SELECT id,user_id,client_id,api_key_ciphertext,roles_json,connected,created_at,updated_at
                             FROM ozon_accounts WHERE id=? AND user_id=?''',
                          (str(account_id),str(user_id))).fetchone()
        if not row:return None
        try:roles=json.loads(row[4] or '{}')
        except (ValueError,TypeError):roles={}
        return {'id':row[0],'user_id':row[1],'client_id':row[2],'api_key_ciphertext':row[3],
                'roles':roles,'connected':bool(row[5]),'created_at':row[6],'updated_at':row[7]}

    def list_ozon_accounts(self,user_id):
        with self.db() as c:
            rows=c.execute('''SELECT id,client_id,roles_json,connected,created_at,updated_at
                             FROM ozon_accounts WHERE user_id=? ORDER BY updated_at DESC,id''',
                          (str(user_id),)).fetchall()
        result=[]
        for row in rows:
            try:roles=json.loads(row[2] or '{}')
            except (ValueError,TypeError):roles={}
            result.append({'id':row[0],'client_id':row[1],'roles':roles,'connected':bool(row[3]),
                           'created_at':row[4],'updated_at':row[5]})
        return result

    def accounts_due_for_digitization(self,day):
        with self.db() as c:
            return c.execute("""SELECT a.id,a.user_id FROM ozon_accounts a
                JOIN users u ON u.id=a.user_id
                WHERE u.is_active=1 AND a.connected=1 AND a.api_key_ciphertext IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM digitization_days d
                                WHERE d.client='account:'||a.id AND d.day=?)
                AND NOT EXISTS (SELECT 1 FROM digitization_morning_attempts m
                                WHERE m.client='account:'||a.id AND m.day=?)""",
                (day,day)).fetchall()

    def accounts_due_for_month_reconciliation(self, first, last, today):
        with self.db() as c:
            return c.execute("""SELECT a.id,a.user_id FROM ozon_accounts a
                JOIN users u ON u.id=a.user_id
                WHERE u.is_active=1 AND a.connected=1 AND a.api_key_ciphertext IS NOT NULL
                AND EXISTS (SELECT 1 FROM digitization_days d
                            WHERE d.client='account:'||a.id AND d.day BETWEEN ? AND ?)
                AND NOT EXISTS (SELECT 1 FROM digitization_month_reconciliations m
                                WHERE m.client='account:'||a.id AND m.month=?
                                AND (m.completed=1 OR m.attempted_on>=?))""",
                (first,last,first,today)).fetchall()

    def claim_month_reconciliation(self, client, month, today):
        with self.db() as c:
            return c.execute("""INSERT INTO digitization_month_reconciliations(client,month,attempted_on)
                VALUES (?,?,?) ON CONFLICT(client,month) DO UPDATE SET attempted_on=excluded.attempted_on
                WHERE completed=0 AND attempted_on<excluded.attempted_on""",
                (client,month,today)).rowcount==1

    def claim_morning_digitization(self,client,day):
        with self.db() as c:
            return c.execute("""INSERT OR IGNORE INTO digitization_morning_attempts(client,day)
                SELECT ?,? WHERE NOT EXISTS (
                    SELECT 1 FROM digitization_days WHERE client=? AND day=?)""",
                (client,day,client,day)).rowcount==1

    def disconnect_ozon_account(self,account_id,user_id):
        with self.db() as c:
            updated=c.execute('''UPDATE ozon_accounts SET api_key_ciphertext=NULL,connected=0,updated_at=?
                         WHERE id=? AND user_id=?''',
                      (datetime.now(timezone.utc).isoformat(),str(account_id),str(user_id)))
            if not updated.rowcount:
                return False
            c.execute('UPDATE auth_sessions SET active_account_id=NULL WHERE user_id=? AND active_account_id=?',
                      (str(user_id),str(account_id)))
            return True

    def upsert_wb_account(self,user_id,client_id,ciphertext,*,seller_sid,account_id=None):
        now=datetime.now(timezone.utc).isoformat()
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            existing=c.execute('SELECT id FROM wb_accounts WHERE user_id=? AND seller_sid=?',
                               (user_id,seller_sid)).fetchone()
            if account_id is None:
                if existing:
                    account_id=existing[0]
                elif client_id:
                    legacy=c.execute('SELECT id FROM wb_accounts WHERE user_id=? AND client_id=?',
                                     (user_id,client_id)).fetchone()
                    account_id=legacy[0] if legacy else None
            if c.execute('SELECT 1 FROM wb_accounts WHERE user_id=? AND connected=1 AND id<>?',
                         (user_id,account_id or '')).fetchone():
                raise ValueError('Можно подключить только один кабинет ВБ. Сначала удалите токен текущего кабинета.')
            if account_id is not None:
                target=c.execute('SELECT seller_sid FROM wb_accounts WHERE id=? AND user_id=?',
                                 (account_id,user_id)).fetchone()
                if target is None:
                    return None
                if target[0] and target[0]!=seller_sid:
                    raise ValueError('Токен принадлежит другому продавцу Wildberries.')
                if existing and existing[0]!=account_id:
                    raise ValueError('Кабинет с этим SID уже подключён.')
                c.execute('''UPDATE wb_accounts SET api_token_ciphertext=?,connected=1,updated_at=?,seller_sid=?
                             WHERE id=? AND user_id=?''',
                          (ciphertext,now,seller_sid,account_id,user_id))
            else:
                account_id=uuid.uuid4().hex
                c.execute('''INSERT INTO wb_accounts(id,user_id,client_id,api_token_ciphertext,connected,
                             created_at,updated_at,seller_sid) VALUES (?,?,?,?,1,?,?,?)''',
                          (account_id,user_id,client_id or account_id,ciphertext,now,now,seller_sid))
        return self.get_wb_account(account_id,user_id)

    def get_wb_account(self,account_id,user_id):
        with self.db() as c:
            row=c.execute('''SELECT id,user_id,client_id,api_token_ciphertext,connected,created_at,updated_at,seller_sid
                             FROM wb_accounts WHERE id=? AND user_id=?''',
                          (str(account_id),str(user_id))).fetchone()
        if not row:return None
        return {'id':row[0],'user_id':row[1],'client_id':row[2],
                'api_token_ciphertext':row[3],'connected':bool(row[4]),
                'created_at':row[5],'updated_at':row[6],'seller_sid':row[7]}

    def list_wb_accounts(self,user_id):
        with self.db() as c:
            rows=c.execute('''SELECT id,client_id,connected,created_at,updated_at,seller_sid
                             FROM wb_accounts WHERE user_id=? ORDER BY updated_at DESC,id''',
                          (str(user_id),)).fetchall()
        return [{'id':row[0],'client_id':row[1],'connected':bool(row[2]),
                 'created_at':row[3],'updated_at':row[4],'seller_sid':row[5]} for row in rows]

    def disconnect_wb_account(self,account_id,user_id):
        with self.db() as c:
            updated=c.execute('''UPDATE wb_accounts SET api_token_ciphertext=NULL,connected=0,updated_at=?
                         WHERE id=? AND user_id=?''',
                      (datetime.now(timezone.utc).isoformat(),str(account_id),str(user_id)))
            if not updated.rowcount:
                return False
            c.execute('UPDATE auth_sessions SET active_account_id=NULL WHERE user_id=? AND active_account_id=?',
                      (str(user_id),str(account_id)))
            return True

    def get_costing_workspace(self,user_id):
        with self.db() as c:
            row=c.execute(
                'SELECT revision,updated_at,payload FROM costing_workspaces WHERE user_id=?',
                (str(user_id),)
            ).fetchone()
        if not row:
            return {'revision':0,'updated_at':None,'products':[],'shipments':[]}
        try:
            data=self._decode_payload(row[2])
        except (ValueError,TypeError):
            data={'products':[],'shipments':[]}
        return {'revision':int(row[0]),'updated_at':row[1],
                'products':data.get('products',[]),'shipments':data.get('shipments',[])}

    def save_costing_workspace(self,user_id,expected_revision,data):
        now=datetime.now(timezone.utc).isoformat()
        payload=self._encode_payload(data)
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            row=c.execute(
                'SELECT revision FROM costing_workspaces WHERE user_id=?',(str(user_id),)
            ).fetchone()
            current=int(row[0]) if row else 0
            if current!=int(expected_revision):
                raise ValueError('Данные уже изменены на другом устройстве. Обновите раздел и повторите сохранение.')
            revision=current+1
            if row:
                changed=c.execute(
                    '''UPDATE costing_workspaces SET revision=?,updated_at=?,payload=?
                       WHERE user_id=? AND revision=?''',
                    (revision,now,payload,str(user_id),current)
                ).rowcount
                if changed!=1:
                    raise ValueError('Данные уже изменены на другом устройстве. Обновите раздел и повторите сохранение.')
            else:
                c.execute(
                    'INSERT INTO costing_workspaces(user_id,revision,updated_at,payload) VALUES (?,?,?,?)',
                    (str(user_id),revision,now,payload)
                )
        return {'revision':revision,'updated_at':now,
                'products':data.get('products',[]),'shipments':data.get('shipments',[])}

    def list_preliminary_costs(self,user_id,query='',limit=200):
        from .purchase_catalog import archive_view, normalized, workspace
        query = normalized(query)
        limit = max(1, min(int(limit), 500))
        result = []
        with self.db() as db:
            _, catalog = workspace(self, db, user_id)
            rows = db.execute("""SELECT id,name,created_at,updated_at,payload,search_name
                                 FROM preliminary_cost_calculations WHERE user_id=?
                                 ORDER BY updated_at DESC,id DESC""", (str(user_id),))
            for key, title, created, updated, raw, search in rows:
                title, draft = archive_view(self, db, user_id, catalog, key, title, self._decode_payload(raw))
                if query and query not in normalized(search) and query not in normalized(title) and not any(
                        query in normalized(p.get('name')) for p in draft['products']):
                    continue
                result.append(dict(id=key, name=title, created_at=created, updated_at=updated))
                if len(result) >= limit:
                    break
        return result

    def preliminary_product_names(self,user_id):
        with self.db() as c:
            rows=c.execute(
                """SELECT payload FROM (
                       SELECT payload,updated_at AS observed_at FROM preliminary_cost_calculations WHERE user_id=?
                       UNION ALL
                       SELECT payload,created_at AS observed_at FROM purchase_shipments WHERE user_id=?
                   ) ORDER BY observed_at DESC""",
                (str(user_id),str(user_id)),
            ).fetchall()
        names=[]
        seen=set()
        for (payload,) in rows:
            data=self._decode_payload(payload)
            products=(data.get("data") or data).get("products") or []
            for product in products:
                name=str(product.get("name") or "").strip()
                normalized=" ".join(name.casefold().split())
                if name and normalized not in seen:
                    names.append(name)
                    seen.add(normalized)
        return names

    def get_preliminary_cost(self,user_id,record_id):
        with self.db() as c:
            row=c.execute(
                '''SELECT id,name,created_at,updated_at,payload
                   FROM preliminary_cost_calculations WHERE id=? AND user_id=?''',
                (str(record_id),str(user_id))
            ).fetchone()
            if not row:
                return None
            try:
                data=self._decode_payload(row[4])
            except (ValueError,TypeError):
                data={}
            from .purchase_catalog import archive_view, workspace
            _, catalog = workspace(self, c, user_id)
            title, data = archive_view(self, c, user_id, catalog, row[0], row[1], data)
        return {
            'id':row[0],'name':title,'created_at':row[2],
            'updated_at':row[3],'data':data,
        }

    def save_preliminary_cost(self,user_id,record_id,name,data,*,shipment=None):
        user_id=str(user_id)
        name=str(name).strip()[:160]
        if not name:
            raise ValueError('Укажите название предварительного расчёта.')
        product_names=' '.join(
            str(item.get('name') or '') for item in (data.get('products') or [])
            if isinstance(item,dict)
        )
        search_name=unicodedata.normalize('NFKC',name+' '+product_names).casefold()
        if shipment:
            from .purchase_catalog import bind_shipment, linked_data, listings
            cards = listings(self, user_id)
        now=datetime.now(timezone.utc).isoformat()
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            if shipment:
                existing=c.execute(
                    "SELECT calculation_id FROM purchase_shipments WHERE user_id=? AND id=?",
                    (user_id,shipment["id"]),
                ).fetchone()
                if existing:
                    return {"id":shipment["id"],"calculation_id":existing[0]}
            if record_id:
                row=c.execute(
                    'SELECT created_at FROM preliminary_cost_calculations WHERE id=? AND user_id=?',
                    (str(record_id),user_id)
                ).fetchone()
                if not row:
                    return None
            if shipment:
                snapshot = bind_shipment(self, c, user_id, data, shipment['calculated'], cards)
                data = linked_data(snapshot)
            payload = self._encode_payload(data)
            if record_id:
                created_at=row[0]
                changed=c.execute(
                    '''UPDATE preliminary_cost_calculations
                       SET name=?,search_name=?,updated_at=?,payload=?
                       WHERE id=? AND user_id=?''',
                    (name,search_name,now,payload,str(record_id),user_id)
                ).rowcount
                if changed!=1:
                    return None
                saved_id=str(record_id)
            else:
                saved_id=uuid.uuid4().hex
                created_at=now
                c.execute(
                    '''INSERT INTO preliminary_cost_calculations
                       (id,user_id,name,search_name,created_at,updated_at,payload)
                       VALUES(?,?,?,?,?,?,?)''',
                    (saved_id,user_id,name,search_name,created_at,now,payload)
                )
            if shipment:
                shipment_payload=self._encode_payload(snapshot)
                c.execute(
                    """INSERT INTO purchase_shipments(id,user_id,calculation_id,name,created_at,payload)
                       VALUES(?,?,?,?,?,?)""",
                    (shipment["id"],user_id,saved_id,name,now,shipment_payload),
                )
                return {"id":shipment["id"],"calculation_id":saved_id}
        return self.get_preliminary_cost(user_id,saved_id)

    def list_purchase_shipments(self,user_id):
        with self.db() as c:
            rows=c.execute(
                """SELECT p.id,p.name,p.created_at,p.payload,
                          (SELECT COUNT(*) FROM purchase_shipment_documents d
                           WHERE d.user_id=p.user_id AND d.shipment_id=p.id)
                   FROM purchase_shipments p
                   WHERE p.user_id=? ORDER BY p.created_at DESC,p.id DESC""",
                (str(user_id),),
            ).fetchall()
        items=[]
        for shipment_id,name,created_at,payload,documents_count in rows:
            snapshot=self._decode_payload(payload)
            route=snapshot["data"]["selectedRoute"]
            summary=snapshot["calculated"]["summary"][route]
            receipt = snapshot.get('receipt')
            items.append({"id":shipment_id,"name":name,"created_at":created_at,
                          "receipt":{k:v for k,v in receipt.items() if k != 'lines'} if receipt else None,
                          "route":route,"quantity":summary["totalQuantity"],"total":summary["totalRub"],
                          "documents_count":documents_count,
                          "departureDate":snapshot["data"].get("departureDate"),
                          "southGatesArrivalDate":snapshot["data"].get("southGatesArrivalDate"),
                          "spbArrivalDate":snapshot["data"].get("spbArrivalDate")})
        return items

    def update_purchase_shipment(self,user_id,shipment_id,name,data,calculated):
        from .purchase_catalog import bind_shipment, listings
        user_id = str(user_id)
        cards = listings(self, user_id)
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            existing = c.execute("SELECT payload FROM purchase_shipments WHERE user_id=? AND id=?",
                                 (user_id, str(shipment_id))).fetchone()
            if not existing:
                return False
            from .purchase_receipts import preserve_receipt
            previous = self._decode_payload(existing[0])
            updated = bind_shipment(self, c, user_id, data, calculated, cards, previous.get('catalogLinks'))
            preserve_receipt(previous, updated)
            payload = self._encode_payload(updated)
            changed = c.execute(
                "UPDATE purchase_shipments SET name=?,payload=? WHERE user_id=? AND id=?",
                (name,payload,str(user_id),str(shipment_id)),
            ).rowcount == 1
            if changed:
                from .purchase_catalog import prune_products
                prune_products(self, c, str(user_id))
            return changed

    def delete_purchase_shipment(self,user_id,shipment_id):
        with self.db() as c:
            c.execute(
                "DELETE FROM purchase_shipment_documents WHERE user_id=? AND shipment_id=?",
                (str(user_id),str(shipment_id)),
            )
            changed = c.execute(
                "DELETE FROM purchase_shipments WHERE user_id=? AND id=?",
                (str(user_id),str(shipment_id)),
            ).rowcount == 1
            if changed:
                from .purchase_catalog import prune_products
                prune_products(self, c, str(user_id))
            return changed

    def get_purchase_shipment(self,user_id,shipment_id):
        with self.db() as c:
            row=c.execute(
                """SELECT id,name,created_at,payload FROM purchase_shipments
                   WHERE user_id=? AND id=?""",
                (str(user_id),str(shipment_id)),
            ).fetchone()
        if row is None:
            return None
        return {"id":row[0],"name":row[1],"created_at":row[2],**self._decode_payload(row[3])}

    def delete_preliminary_cost(self,user_id,record_id):
        with self.db() as c:
            c.execute(
                'DELETE FROM preliminary_cost_calculations WHERE id=? AND user_id=?',
                (str(record_id),str(user_id))
            )
            return c.total_changes>0

    def save_barcode_label(self,user_id,label_id,product_name,barcode_code,data):
        user_id=str(user_id)
        product_name=str(product_name).strip()[:300]
        search_name=unicodedata.normalize('NFKC',product_name).casefold()
        barcode_code=str(barcode_code or '')[:13]
        payload=self._encode_payload(data)
        now=datetime.now(timezone.utc).isoformat()
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            if label_id:
                row=c.execute(
                    'SELECT created_at FROM barcode_labels WHERE id=? AND user_id=?',
                    (str(label_id),user_id)
                ).fetchone()
                if not row:
                    return None
                created_at=row[0]
                changed=c.execute(
                    '''UPDATE barcode_labels SET product_name=?,search_name=?,barcode_code=?,
                       updated_at=?,payload=? WHERE id=? AND user_id=?''',
                    (product_name,search_name,barcode_code,now,payload,str(label_id),user_id)
                ).rowcount
                if changed!=1:
                    return None
                saved_id=str(label_id)
            else:
                saved_id=uuid.uuid4().hex
                created_at=now
                c.execute(
                    '''INSERT INTO barcode_labels
                       (id,user_id,product_name,search_name,barcode_code,created_at,updated_at,payload)
                       VALUES(?,?,?,?,?,?,?,?)''',
                    (saved_id,user_id,product_name,search_name,barcode_code,created_at,now,payload)
                )
        return self.get_barcode_label(user_id,saved_id)

    def list_barcode_labels(self,user_id,query='',limit=None):
        # SQLite LIMIT -1 returns the entire archive; callers may still request an explicit cap.
        row_limit=-1 if limit is None else max(1,min(int(limit),1000))
        normalized=unicodedata.normalize('NFKC',str(query or '')).casefold().strip()
        with self.db() as c:
            if normalized:
                escaped=normalized.replace('!','!!').replace('%','!%').replace('_','!_')
                rows=c.execute(
                    """SELECT id,product_name,barcode_code,created_at,updated_at
                       FROM barcode_labels WHERE user_id=? AND search_name LIKE ? ESCAPE '!'
                       ORDER BY updated_at DESC,id DESC LIMIT ?""",
                    (str(user_id),'%'+escaped+'%',row_limit)
                ).fetchall()
            else:
                rows=c.execute(
                    """SELECT id,product_name,barcode_code,created_at,updated_at
                       FROM barcode_labels WHERE user_id=?
                       ORDER BY updated_at DESC,id DESC LIMIT ?""",
                    (str(user_id),row_limit)
                ).fetchall()
        return [
            {'id':row[0],'name':row[1],'code':row[2],
             'created_at':row[3],'updated_at':row[4]}
            for row in rows
        ]

    def barcode_field_history(self,user_id,field_keys):
        # Reuse the user's encrypted archive, never another user's labels.
        history={key:[] for key in sorted(field_keys)}
        seen={key:set() for key in history}
        with self.db() as c:
            rows=c.execute(
                """SELECT payload FROM barcode_labels WHERE user_id=?
                   ORDER BY updated_at DESC,id DESC""",
                (str(user_id),)
            )
            for (payload,) in rows:
                try:
                    data=self._decode_payload(payload)
                except (ValueError,TypeError):
                    continue
                values=data.get('values') if isinstance(data,dict) else None
                if not isinstance(values,dict):
                    continue
                for key in history:
                    value=values.get(key)
                    if not isinstance(value,str):
                        continue
                    value=value.strip()
                    if value and value not in seen[key]:
                        seen[key].add(value)
                        history[key].append(value)
        return history

    def get_barcode_label(self,user_id,label_id):
        with self.db() as c:
            row=c.execute(
                '''SELECT id,product_name,barcode_code,created_at,updated_at,payload
                   FROM barcode_labels WHERE id=? AND user_id=?''',
                (str(label_id),str(user_id))
            ).fetchone()
        if not row:
            return None
        try:
            data=self._decode_payload(row[5])
        except (ValueError,TypeError):
            data={}
        return {
            'id':row[0],'name':row[1],'code':row[2],
            'created_at':row[3],'updated_at':row[4],'data':data
        }

    def delete_barcode_label(self,user_id,label_id):
        with self.db() as c:
            c.execute(
                'DELETE FROM barcode_labels WHERE id=? AND user_id=?',
                (str(label_id),str(user_id))
            )
            return c.total_changes>0

    def migrate_legacy_client_data(self,client_id,account_scope,account_id):
        client_id=str(client_id)
        with self.db() as c:
            done=c.execute('SELECT 1 FROM legacy_data_migrations WHERE client_id=?',(client_id,)).fetchone()
            if done:return False
            c.execute('''INSERT INTO snapshots(client,kind,at,payload)
                         SELECT ?,kind,at,payload FROM snapshots WHERE client=?''',(account_scope,client_id))
            c.execute('''INSERT OR IGNORE INTO api_cache(client,namespace,cache_key,updated_at,payload)
                         SELECT ?,namespace,cache_key,updated_at,payload FROM api_cache WHERE client=?''',
                      (account_scope,client_id))
            c.execute('''INSERT OR IGNORE INTO digitization_periods(client,date_from,date_to,updated_at,payload)
                         SELECT ?,date_from,date_to,updated_at,payload FROM digitization_periods WHERE client=?''',
                      (account_scope,client_id))
            c.execute('''INSERT OR IGNORE INTO digitization_days(client,day,updated_at,payload)
                         SELECT ?,day,updated_at,payload FROM digitization_days WHERE client=?''',
                      (account_scope,client_id))
            c.execute('DELETE FROM snapshots WHERE client=?',(client_id,))
            c.execute('DELETE FROM api_cache WHERE client=?',(client_id,))
            c.execute('DELETE FROM digitization_periods WHERE client=?',(client_id,))
            c.execute('DELETE FROM digitization_days WHERE client=?',(client_id,))
            c.execute('INSERT INTO legacy_data_migrations(client_id,account_id,migrated_at) VALUES (?,?,?)',
                      (client_id,str(account_id),datetime.now(timezone.utc).isoformat()))
            for table in ('snapshots','api_cache','digitization_periods','digitization_days'):
                rows=c.execute(f'SELECT rowid,payload FROM {table} WHERE client=?',(account_scope,)).fetchall()
                for rowid,payload in rows:
                    if not str(payload).startswith('enc:v1:'):
                        try:encoded=self._encode_payload(json.loads(payload))
                        except (ValueError,TypeError):continue
                        c.execute(f'UPDATE {table} SET payload=? WHERE rowid=?',(encoded,rowid))
        return True

    @staticmethod
    def _period_bounds(data):
        if not isinstance(data,dict):
            return None,None
        first=str(data.get('since') or '').strip()
        last=str(data.get('to') or '').strip()
        return (first,last) if first and last else (None,None)

    def _migrate_digitization_periods(self,c):
        # Keep legacy exact-period snapshots for backwards compatibility. Single
        # closed-day snapshots are also promoted into the new daily source.
        rows=c.execute(
            "SELECT client,at,payload FROM snapshots WHERE kind='digitization' ORDER BY id ASC"
        ).fetchall()
        for client,at,payload in rows:
            try:
                data=self._decode_payload(payload)
            except (ValueError,TypeError):
                continue
            first,last=self._period_bounds(data)
            if not first or not last:
                continue
            c.execute('''INSERT INTO digitization_periods(client,date_from,date_to,updated_at,payload)
                         VALUES (?,?,?,?,?)
                         ON CONFLICT(client,date_from,date_to) DO UPDATE SET
                         updated_at=excluded.updated_at,payload=excluded.payload''',
                      (str(client),first,last,str(at),self._encode_payload(data)))
            effective=str(data.get('effective_to') or last)
            if first == effective:
                day_payload=dict(data)
                day_payload['since']=first
                day_payload['to']=first
                day_payload['effective_to']=first
                day_payload['current_day_excluded']=False
                encoded=self._encode_payload(day_payload)
                c.execute('''INSERT INTO digitization_days(client,day,updated_at,payload)
                             VALUES (?,?,?,?)
                             ON CONFLICT(client,day) DO NOTHING''',
                          (str(client),first,str(at),encoded))

    def list_operating_expenses(self,user_id):
        with self.db() as c:
            rows=[self._decode_payload(row[0]) for row in c.execute(
                'SELECT payload FROM operating_expenses WHERE user_id=? AND deleted=0', (user_id,))]
            documents={}
            for expense_id,identity,name,size,at in c.execute(
                    'SELECT expense_id,id,filename,byte_size,added_at FROM expense_documents WHERE user_id=? ORDER BY added_at,id', (user_id,)):
                documents.setdefault(expense_id,[]).append({'id':identity,'name':name,'size':size,'added_at':at})
            return [{**row,'documents':documents[row['id']]} if row['id'] in documents else row for row in rows]

    def import_operating_expenses(self,user_id,rows):
        # Insert-only, including tombstones: stale browser copies must never
        # overwrite server edits or resurrect a deleted expense.
        with self.db() as c:
            for row in rows:
                c.execute("INSERT INTO operating_expenses(user_id,id,payload) VALUES (?,?,?) ON CONFLICT(user_id,id) DO NOTHING",
                          (user_id,row['id'],self._encode_payload(row)))

    def create_operating_expense(self,user_id,row):
        with self.db() as c:
            inserted=c.execute('INSERT INTO operating_expenses(user_id,id,payload) VALUES (?,?,?) ON CONFLICT(user_id,id) DO NOTHING',
                               (user_id,row['id'],self._encode_payload(row))).rowcount
            if inserted:
                return True
            existing=c.execute('SELECT payload,deleted FROM operating_expenses WHERE user_id=? AND id=?', (user_id,row['id'])).fetchone()
            return not existing[1] and self._decode_payload(existing[0])==row

    def update_operating_expense(self,user_id,row):
        with self.db() as c:
            return bool(c.execute('UPDATE operating_expenses SET payload=? WHERE user_id=? AND id=? AND deleted=0',
                                  (self._encode_payload(row),user_id,row['id'])).rowcount)

    def delete_operating_expense(self,user_id,expense_id):
        with self.db() as c:
            c.execute('DELETE FROM expense_documents WHERE user_id=? AND expense_id=?', (user_id,expense_id))
            # Keep only the identity for import deduplication, not deleted content.
            return bool(c.execute("UPDATE operating_expenses SET deleted=1,payload='{}' WHERE user_id=? AND id=?",
                                  (user_id,expense_id)).rowcount)

    @contextmanager
    def db(self):
        connection=sqlite3.connect(self.path, timeout=30)
        connection.execute('PRAGMA foreign_keys=ON')
        connection.execute('PRAGMA busy_timeout=30000')
        connection.execute('PRAGMA secure_delete=ON')
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def save(self,client,kind,data):
        payload=self._encode_payload(data)
        at=datetime.now(timezone.utc).isoformat()
        with self.db() as c:
            c.execute('INSERT INTO snapshots(client,kind,at,payload) VALUES (?,?,?,?)',
                      (client,kind,at,payload))
            if kind=='digitization':
                first,last=self._period_bounds(data)
                if first and last:
                    c.execute('''INSERT INTO digitization_periods(client,date_from,date_to,updated_at,payload)
                                 VALUES (?,?,?,?,?)
                                 ON CONFLICT(client,date_from,date_to) DO UPDATE SET
                                 updated_at=excluded.updated_at,payload=excluded.payload''',
                              (str(client),first,last,at,payload))

    def save_delivery_event(self,client,event_id,posting_number,delivered_at):
        """Store a verified FBO webhook once, using Ozon's immutable UUID."""
        at=datetime.now(timezone.utc).isoformat()
        with self.db() as c:
            cur=c.execute(
                'INSERT OR IGNORE INTO ozon_delivery_events '
                '(client,event_id,posting_number,delivered_at,created_at) VALUES (?,?,?,?,?)',
                (str(client),str(event_id),str(posting_number),str(delivered_at),at)
            )
        return cur.rowcount==1

    def attach_delivery_event_products(self,client,event_id,products):
        if not isinstance(products,list):
            raise ValueError('Некорректные товары отправления.')
        payload=self._encode_payload(products)
        with self.db() as c:
            c.execute('''UPDATE ozon_delivery_events SET products_payload=?
                         WHERE client=? AND event_id=?''',
                      (payload,str(client),str(event_id)))

    def delivery_events(self,client):
        with self.db() as c:
            rows=c.execute(
                'SELECT event_id,posting_number,delivered_at,products_payload '
                'FROM ozon_delivery_events WHERE client=?',
                (str(client),)
            ).fetchall()
        return [
            {'event_id':r[0],'scheme':'FBO','posting_number':r[1],
             'delivered_at':r[2],
             'products':self._decode_payload(r[3]) if r[3] else None}
            for r in rows
        ]

    def save_history(self,client,data):
        """Append a cumulative FBO/FBS history snapshot without discarding older postings."""
        if not isinstance(data,dict):
            raise ValueError('Некорректная история отправлений.')
        at=datetime.now(timezone.utc).isoformat()
        with self.db() as c:
            previous_row=c.execute(
                "SELECT at,payload FROM snapshots WHERE client=? AND kind='history' ORDER BY at DESC,id DESC LIMIT 1",
                (str(client),)
            ).fetchone()
            previous_at=previous_row[0] if previous_row else None
            try:
                previous=self._decode_payload(previous_row[1]) if previous_row else {}
            except (ValueError,TypeError):
                previous={}

            merged={}
            for raw in previous.get('postings') or []:
                if not isinstance(raw,dict):
                    continue
                item=dict(raw)
                scheme=str(item.get('scheme') or 'FBO').upper()
                number=str(item.get('number') or '').strip()
                if not number:
                    continue
                item['scheme']=scheme
                merged[(scheme,number)]=item

            incoming=data.get('postings') or []
            if not isinstance(incoming,list):
                raise ValueError('Некорректный список отправлений.')
            for raw in incoming:
                if not isinstance(raw,dict):
                    raise ValueError('Некорректная запись отправления.')
                item=dict(raw)
                scheme=str(item.get('scheme') or 'FBO').upper()
                number=str(item.get('number') or '').strip()
                if not number:
                    raise ValueError('У отправления отсутствует номер.')
                item['scheme']=scheme
                old=merged.get((scheme,number))
                if old:
                    observations=list(old.get('status_observations') or [])
                    if not observations and old.get('status'):
                        observations.append({
                            'status':old.get('status'),
                            'substatus':old.get('substatus') or '',
                            'observed_at':old.get('last_seen_at') or previous_at,
                            'source':'isk_sync',
                        })
                    if (
                        old.get('status') != item.get('status')
                        or (old.get('substatus') or '') != (item.get('substatus') or '')
                    ):
                        observations.append({
                            'status':item.get('status'),
                            'substatus':item.get('substatus') or '',
                            'observed_at':at,
                            'source':'isk_sync',
                        })
                    item['first_seen_at']=old.get('first_seen_at') or previous_at or at
                    item['status_observations']=observations
                else:
                    item['first_seen_at']=at
                    item['status_observations']=[{
                        'status':item.get('status'),
                        'substatus':item.get('substatus') or '',
                        'observed_at':at,
                        'source':'isk_sync',
                    }]
                item['last_seen_at']=at
                merged[(scheme,number)]=item

            old_sources=previous.get('sources') or {}
            new_sources=data.get('sources') or {}
            if not new_sources:
                represented={str(row.get('scheme') or 'FBO').lower() for row in incoming}
                new_sources={name:{'ok':True} for name in represented}
            sources={}
            for scheme in ('fbo','fbs'):
                attempted=new_sources.get(scheme)
                old_source=old_sources.get(scheme) or {}
                if attempted and attempted.get('ok'):
                    sources[scheme]={
                        **old_source,**attempted,
                        'ok':True,'last_success_at':at,'last_attempt_at':at,'last_error':None,
                    }
                elif attempted:
                    sources[scheme]={
                        **old_source,'ok':False,'last_attempt_at':at,
                        'last_error':str(attempted.get('error') or 'Загрузка недоступна.'),
                    }
                elif old_source:
                    sources[scheme]=old_source

            result=dict(previous)
            result.update(data)
            result['sources']=sources
            result['postings']=sorted(
                merged.values(),
                key=lambda row:str(row.get('created_at') or row.get('in_process_at') or ''),
                reverse=True,
            )
            result['counts']={
                'fbo':sum(1 for row in result['postings'] if row.get('scheme')=='FBO'),
                'fbs':sum(1 for row in result['postings'] if row.get('scheme')=='FBS'),
            }
            if previous.get('since') and data.get('since'):
                result['since']=min(str(previous['since']),str(data['since']))
            if previous.get('to') and data.get('to'):
                result['to']=max(str(previous['to']),str(data['to']))
            if new_sources.get('fbo',{}).get('ok'):
                result['warehouse_attribution']=bool(data.get('warehouse_attribution'))
            elif previous.get('warehouse_attribution') is not None:
                result['warehouse_attribution']=previous.get('warehouse_attribution')
            result['errors']=list(data.get('errors') or [])

            payload=self._encode_payload(result)
            c.execute(
                'INSERT INTO snapshots(client,kind,at,payload) VALUES (?,?,?,?)',
                (str(client),'history',at,payload)
            )
        return {'at':at,**result}

    def latest(self,client,kind):
        with self.db() as c:
            row=c.execute('SELECT at,payload FROM snapshots WHERE client=? AND kind=? ORDER BY at DESC,id DESC LIMIT 1',
                          (client,kind)).fetchone()
        return {'at':row[0],**self._decode_payload(row[1])} if row else None

    def digitization_period(self,client,date_from,date_to):
        with self.db() as c:
            row=c.execute('''SELECT updated_at,payload FROM digitization_periods
                             WHERE client=? AND date_from=? AND date_to=? LIMIT 1''',
                          (str(client),str(date_from),str(date_to))).fetchone()
        if not row:
            return None
        return {'at':row[0],**self._decode_payload(row[1])}

    def digitization_period_count(self,client):
        with self.db() as c:
            row=c.execute('SELECT COUNT(*) FROM digitization_periods WHERE client=?',(str(client),)).fetchone()
        return int(row[0] or 0)

    def save_digitization_day(self,client,day,data):
        return self.save_digitization_days(client, [(day, data)])

    def save_digitization_days(self, client, days, reconciled_month=None):
        at=datetime.now(timezone.utc).isoformat()
        rows=[(str(client),str(day),at,self._encode_payload(data)) for day,data in days]
        with self.db() as c:
            c.executemany('''INSERT INTO digitization_days(client,day,updated_at,payload)
                             VALUES (?,?,?,?)
                             ON CONFLICT(client,day) DO UPDATE SET
                             updated_at=excluded.updated_at,payload=excluded.payload''', rows)
            if reconciled_month is not None:
                c.execute("""UPDATE digitization_month_reconciliations SET completed=1
                             WHERE client=? AND month=?""", (client,reconciled_month))
        return at

    def digitization_days_between(self,client,date_from,date_to):
        with self.db() as c:
            rows=c.execute('''SELECT day,updated_at,payload FROM digitization_days
                              WHERE client=? AND day>=? AND day<=? ORDER BY day ASC''',
                           (str(client),str(date_from),str(date_to))).fetchall()
        result=[]
        for day,updated_at,payload in rows:
            try:
                data=self._decode_payload(payload)
            except (ValueError,TypeError):
                continue
            result.append({'day':day,'at':updated_at,**data})
        return result

    @staticmethod
    def _iso_days(date_from,date_to):
        try:
            first=date.fromisoformat(str(date_from))
            last=date.fromisoformat(str(date_to))
        except ValueError:
            return []
        result=[]
        current=first
        while current<=last:
            result.append(current.isoformat())
            current+=timedelta(days=1)
        return result

    def digitization_missing_days(self,client,date_from,date_to):
        wanted=self._iso_days(date_from,date_to)
        if not wanted:
            return []
        with self.db() as c:
            rows=c.execute('''SELECT day FROM digitization_days
                              WHERE client=? AND day>=? AND day<=?''',
                           (str(client),str(date_from),str(date_to))).fetchall()
        present={str(row[0]) for row in rows}
        return [day for day in wanted if day not in present]

    def digitization_coverage(self,client,date_from=None,date_to=None):
        with self.db() as c:
            stats=c.execute('''SELECT COUNT(*),MIN(day),MAX(day),MAX(updated_at)
                               FROM digitization_days WHERE client=?''',
                            (str(client),)).fetchone()
        result={
            'days':int(stats[0] or 0),
            'first_day':stats[1],
            'last_day':stats[2],
            'updated_at':stats[3],
        }
        if date_from is not None and date_to is not None:
            wanted=self._iso_days(date_from,date_to)
            missing=self.digitization_missing_days(client,date_from,date_to)
            result.update({
                'requested_days':len(wanted),
                'available_days':max(0,len(wanted)-len(missing)),
                'missing_days':missing,
                'complete':bool(wanted) and not missing,
            })
        return result

    def snapshots_after(self,client,kind,last_id):
        with self.db() as c:
            rows=c.execute(
                'SELECT id,at,payload FROM snapshots WHERE client=? AND kind=? AND id>? ORDER BY id',
                (client,kind,last_id),
            )
            for row_id,at,payload in rows:
                yield row_id,{'at':at,**self._decode_payload(payload)}

    def between(self,client,kind,at_from,at_to,limit=5000):
        with self.db() as c:
            rows=c.execute(
                'SELECT at,payload FROM snapshots WHERE client=? AND kind=? AND at>=? AND at<=? ORDER BY at ASC,id ASC LIMIT ?',
                (client,kind,at_from,at_to,int(limit))
            ).fetchall()
        return [{'at':at,**self._decode_payload(payload)} for at,payload in rows]

    def cache_get(self,client,namespace,cache_key,max_age=None):
        """Read one reusable API response if it is still fresh enough."""
        with self.db() as c:
            row=c.execute(
                'SELECT updated_at,payload FROM api_cache WHERE client=? AND namespace=? AND cache_key=?',
                (str(client),str(namespace),str(cache_key))
            ).fetchone()
            if not row:
                return None
            updated_at,payload=row
            if max_age is not None and time.time()-float(updated_at)>float(max_age):
                c.execute(
                    'DELETE FROM api_cache WHERE client=? AND namespace=? AND cache_key=?',
                    (str(client),str(namespace),str(cache_key))
                )
                return None
        try:
            value=self._decode_payload(payload)
        except (ValueError,TypeError):
            self.cache_delete(client,namespace,cache_key)
            return None
        return value

    def cache_put(self,client,namespace,cache_key,data):
        payload=self._encode_payload(data)
        with self.db() as c:
            c.execute('''INSERT INTO api_cache(client,namespace,cache_key,updated_at,payload)
                         VALUES (?,?,?,?,?)
                         ON CONFLICT(client,namespace,cache_key) DO UPDATE SET
                         updated_at=excluded.updated_at,payload=excluded.payload''',
                      (str(client),str(namespace),str(cache_key),time.time(),payload))

    def cache_delete(self,client,namespace,cache_key):
        with self.db() as c:
            c.execute('DELETE FROM api_cache WHERE client=? AND namespace=? AND cache_key=?',
                      (str(client),str(namespace),str(cache_key)))

    def cache_stats(self,client,namespace=None):
        with self.db() as c:
            if namespace is None:
                row=c.execute('SELECT COUNT(*),COALESCE(SUM(LENGTH(payload)),0) FROM api_cache WHERE client=?',
                              (str(client),)).fetchone()
            else:
                row=c.execute('''SELECT COUNT(*),COALESCE(SUM(LENGTH(payload)),0)
                                 FROM api_cache WHERE client=? AND namespace=?''',
                              (str(client),str(namespace))).fetchone()
        return {'entries':int(row[0] or 0),'bytes':int(row[1] or 0)}
