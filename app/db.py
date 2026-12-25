"""PostgreSQL is the transactional source of truth; seed data is idempotent."""
import json, uuid
from functools import lru_cache
from pathlib import Path
import psycopg
from psycopg.rows import dict_row
from app.config import settings


DATA=Path(__file__).resolve().parents[1]/'data'


def connect():
    if not settings.database_url: raise RuntimeError('DATABASE_URL is required')
    return psycopg.connect(settings.database_url,row_factory=dict_row)


def init():
    with connect() as c:
        c.execute('CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,customer TEXT,status TEXT,amount NUMERIC(12,2),delivered BOOLEAN DEFAULT FALSE,refunded BOOLEAN DEFAULT FALSE)')
        c.execute('CREATE TABLE IF NOT EXISTS events(id UUID PRIMARY KEY,thread_id TEXT,kind TEXT,detail JSONB,created_at TIMESTAMPTZ DEFAULT now())')
        c.execute('CREATE TABLE IF NOT EXISTS messages(id UUID PRIMARY KEY,thread_id TEXT,role TEXT,content TEXT,created_at TIMESTAMPTZ DEFAULT now())')
        c.execute('CREATE TABLE IF NOT EXISTS refund_requests(id UUID PRIMARY KEY,thread_id TEXT NOT NULL,order_id TEXT NOT NULL,decision TEXT NOT NULL,amount NUMERIC(12,2) NOT NULL,created_at TIMESTAMPTZ DEFAULT now(),decided_at TIMESTAMPTZ)')
        c.execute('CREATE TABLE IF NOT EXISTS memory_facts(thread_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT now(), PRIMARY KEY(thread_id,key))')
        c.execute('CREATE TABLE IF NOT EXISTS knowledge_documents(id TEXT PRIMARY KEY,title TEXT,body TEXT,created_at TIMESTAMPTZ DEFAULT now())')
        c.execute('CREATE TABLE IF NOT EXISTS customers(email TEXT PRIMARY KEY,name TEXT NOT NULL,name_ar TEXT NOT NULL,password_hash TEXT)')
        c.execute('CREATE TABLE IF NOT EXISTS customer_sessions(token_hash TEXT PRIMARY KEY,email TEXT NOT NULL REFERENCES customers(email),expires_at TIMESTAMPTZ NOT NULL)')
        c.execute('CREATE TABLE IF NOT EXISTS conversation_owners(thread_id TEXT PRIMARY KEY,email TEXT NOT NULL REFERENCES customers(email))')
        c.execute('ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_email TEXT REFERENCES customers(email)')
        for o in json.loads((DATA/'orders.json').read_text(encoding='utf-8')):
            c.execute('INSERT INTO orders(id,customer,status,amount,delivered,refunded) VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO NOTHING',(o['id'],o['customer'],o['status'],o['amount'],o['delivered'],o['refunded']))
        for u in json.loads((DATA/'customers.json').read_text(encoding='utf-8')):
            c.execute('INSERT INTO customers(email,name,name_ar) VALUES(%s,%s,%s) ON CONFLICT (email) DO NOTHING',(u['email'],u['name'],u['name_ar']))
            c.execute('UPDATE orders SET customer_email=%s WHERE id=ANY(%s) AND customer_email IS NULL',(u['email'],u['orders']))
        for d in json.loads((DATA/'policies.json').read_text(encoding='utf-8')):
            c.execute('INSERT INTO knowledge_documents(id,title,body) VALUES(%s,%s,%s) ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title,body=EXCLUDED.body',(d['id'],d['title'],d['text']))


def event(thread,kind,detail):
    with connect() as c:c.execute('INSERT INTO events(id,thread_id,kind,detail) VALUES(%s,%s,%s,%s::jsonb)',(uuid.uuid4(),thread,kind,json.dumps(detail,default=str)))


def message(thread,role,content):
    with connect() as c:c.execute('INSERT INTO messages(id,thread_id,role,content) VALUES(%s,%s,%s,%s)',(uuid.uuid4(),thread,role,content))


def history(thread,limit=12):
    with connect() as c:return list(reversed(c.execute('SELECT role,content FROM messages WHERE thread_id=%s ORDER BY created_at DESC,id DESC LIMIT %s',(thread,limit)).fetchall()))


def policies():
    with connect() as c:return c.execute('SELECT id,title,body FROM knowledge_documents ORDER BY id').fetchall()


@lru_cache(maxsize=1)
def _policy_translations():
    docs=json.loads((DATA/'policies.json').read_text(encoding='utf-8'))
    return {(d['title'],d['text']):{'title_ar':d['title_ar'],'text_ar':d['text_ar']} for d in docs if d.get('text_ar')}


def policy_translation(title,text):
    # Matched on the full English text, so an edited policy never shows an outdated translation.
    return _policy_translations().get((title,text),{})


def get_order(order_id, email):
    # Filtered by owner here, so no agent can ever load another customer's order.
    with connect() as c:
        row=c.execute('SELECT * FROM orders WHERE id=%s AND customer_email=%s',(order_id,email)).fetchone()
        if row:row['amount']=float(row['amount'])
        return row

    
def refund(order_id):
    with connect() as c:return bool(c.execute("UPDATE orders SET refunded=TRUE,status='Refund approved' WHERE id=%s AND refunded=FALSE RETURNING id",(order_id,)).fetchone())



def save_fact(thread_id, key, value):
    with connect() as c:
        c.execute('INSERT INTO memory_facts(thread_id,key,value) VALUES(%s,%s,%s) ON CONFLICT(thread_id,key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()', (thread_id,key,value))


def facts(thread_id):
    with connect() as c:
        return {r['key']: r['value'] for r in c.execute('SELECT key,value FROM memory_facts WHERE thread_id=%s',(thread_id,)).fetchall()}


def record_refund_request(thread_id, order_id, amount):
    with connect() as c:
        existing=c.execute("SELECT id FROM refund_requests WHERE thread_id=%s AND order_id=%s AND decision='pending'",(thread_id,order_id)).fetchone()
        if existing: return str(existing['id'])
        rid=uuid.uuid4()
        c.execute('INSERT INTO refund_requests(id,thread_id,order_id,decision,amount) VALUES(%s,%s,%s,%s,%s)',(rid,thread_id,order_id,'pending',amount))
        return str(rid)


def decide_refund_request(request_id, approved):
    # Lock the request row and order row in one transaction. No duplicate approval.
    with connect() as c:
        req=c.execute('SELECT * FROM refund_requests WHERE id=%s FOR UPDATE',(request_id,)).fetchone()
        if not req: raise ValueError('Unknown refund request')
        if req['decision']!='pending': return req['decision']
        order=c.execute('SELECT * FROM orders WHERE id=%s FOR UPDATE',(req['order_id'],)).fetchone()
        if not order: raise ValueError('Order not found')
        if approved and order['refunded']: outcome='already_refunded'
        elif approved and order['delivered']: outcome='needs_return_review'
        elif approved:
            c.execute("UPDATE orders SET refunded=TRUE,status='Refund approved' WHERE id=%s",(req['order_id'],))
            outcome='approved'
        else: outcome='rejected'
        c.execute('UPDATE refund_requests SET decision=%s,decided_at=now() WHERE id=%s',(outcome,request_id))
        return outcome


def customer_orders(email):
    with connect() as c:
        rows=c.execute('SELECT id,status,amount,refunded FROM orders WHERE customer_email=%s ORDER BY id',(email,)).fetchall()
    return [dict(r,amount=float(r['amount'])) for r in rows]


def conversation_owner(thread_id):
    with connect() as c:
        return c.execute('SELECT u.email,u.name,u.name_ar FROM conversation_owners o JOIN customers u USING(email) WHERE o.thread_id=%s',(thread_id,)).fetchone()


def claim_conversation(thread_id, email):
    with connect() as c:c.execute('INSERT INTO conversation_owners(thread_id,email) VALUES(%s,%s) ON CONFLICT DO NOTHING',(thread_id,email))


def review_desk():
    """Everything the review desk lists: waiting refunds (oldest first), recent conversations and orders."""
    with connect() as c:
        pending=c.execute("SELECT r.thread_id,r.order_id,r.amount,r.created_at,o.status FROM refund_requests r JOIN orders o ON o.id=r.order_id WHERE r.decision='pending' ORDER BY r.created_at").fetchall()
        conversations=c.execute("SELECT thread_id,(array_agg(content ORDER BY created_at) FILTER (WHERE role='user'))[1] AS title,max(created_at) AS updated_at FROM messages GROUP BY thread_id ORDER BY updated_at DESC LIMIT 8").fetchall()
        orders=c.execute('SELECT id,status,amount,refunded FROM orders ORDER BY id').fetchall()
    return {'pending':[dict(r,amount=float(r['amount'])) for r in pending],'conversations':conversations,
            'orders':[dict(r,amount=float(r['amount'])) for r in orders]}
