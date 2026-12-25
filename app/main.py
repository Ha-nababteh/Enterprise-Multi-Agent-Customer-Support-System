"""FastAPI API: real cloud services, durable conversation, isolated Pinecone memory."""
import uuid, json, logging
from pathlib import Path
import rius
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.types import Command
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field
from app.config import settings
from app.db import init, connect, message, event, policies, history, save_fact, facts, review_desk, customer_orders, conversation_owner, claim_conversation
from app.services import customer_auth
from app.services.guardrails import validate
from app.services.facts import extract_facts
from app.services.language import is_arabic
from app.services.memory import seed_policies, upsert_fact, index
from app.services.reviewer_auth import COOKIE, SESSION_SECONDS, check_password, new_session, require_reviewer
from app.agents.workflow import build


BASE = Path(__file__).parent
app = FastAPI(title='Enterprise Multi-Agent Support')
app.mount('/static', StaticFiles(directory=BASE/'static'), name='static')
templates = Jinja2Templates(directory=BASE/'templates')
REVIEWER = [Depends(require_reviewer)]  # every endpoint that shows internal data or decides a refund
workflow = None
_checkpoint_context = None



@app.on_event('startup')
def startup():
    global workflow, _checkpoint_context
    if not settings.database_url: raise RuntimeError('DATABASE_URL is required')
    init()
    customer_auth.set_demo_password()
    if settings.rius_api_key:
        rius.init(api_key=settings.rius_api_key, service_name=settings.rius_service_name,
                  capture_content=settings.rius_capture_content)
    _checkpoint_context = PostgresSaver.from_conn_string(settings.database_url)
    checkpointer = _checkpoint_context.__enter__()
    checkpointer.setup()
    workflow = build(checkpointer)
    # Fail startup loudly if Pinecone/Bedrock ingestion cannot initialize.
    result = seed_policies(policies())
    event('system', 'knowledge_seeded', result)



@app.on_event('shutdown')
def shutdown():
    if _checkpoint_context is not None: _checkpoint_context.__exit__(None,None,None)

class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    # The conversation id is the customer's only key to it, so short guessable ids are refused.
    thread_id: str | None = Field(default=None, min_length=16, max_length=64)

class ApprovalRequest(BaseModel):
    thread_id: str
    approved: bool

class CustomerLogin(BaseModel):
    email: str = Field(max_length=200)
    password: str = Field(max_length=200)

class LoginRequest(BaseModel):
    password: str = Field(max_length=200)

def view(thread_id):
    state = workflow.get_state({'configurable': {'thread_id': thread_id}})
    if state.interrupts:
        return {'thread_id':thread_id,'status':'approval_required','approval':state.interrupts[0].value}
    return {'thread_id':thread_id,'status':'completed',
            'answer':state.values.get('answer','No response available.'),
            'sign_in':bool(state.values.get('needs_sign_in'))}

def open_conversation(thread_id, customer):
    # Once a signed-in customer uses a conversation, it is private to that customer.
    owner = conversation_owner(thread_id)
    if owner and (not customer or owner['email'] != customer['email']):
        raise HTTPException(404,'Conversation not found.')

def client_address(request): return request.client.host if request.client else 'unknown'

def customer_view(result):
    # The customer learns that a person is reviewing the refund, not the internal advice.
    if result['status'] != 'approval_required': return result
    approval = result['approval']
    return {'thread_id':result['thread_id'],'status':'under_review',
            'review':{'order_id':approval['order_id'],'amount':approval['amount']}}

# ---------- Customer ----------

@app.get('/')
def home(request: Request): return templates.TemplateResponse(request, 'index.html', {})

@app.post('/api/login')
def customer_login(req: CustomerLogin, request: Request, response: Response):
    token = customer_auth.sign_in(req.email, req.password, client_address(request))
    response.set_cookie(customer_auth.COOKIE, token, max_age=customer_auth.SESSION_SECONDS, httponly=True, samesite='strict',
                        secure=request.url.scheme == 'https')
    return {'ok':True}

@app.post('/api/logout')
def customer_logout(request: Request, response: Response):
    customer_auth.sign_out(request.cookies.get(customer_auth.COOKIE))
    response.delete_cookie(customer_auth.COOKIE)
    return {'ok':True}

@app.get('/api/me')
def me(customer=Depends(customer_auth.current_customer)):
    return {'customer':customer,'orders':customer_orders(customer['email']) if customer else []}

@app.get('/api/conversation/{thread_id}')
def conversation(thread_id: str, customer=Depends(customer_auth.current_customer)):
    open_conversation(thread_id, customer)
    result = customer_view(view(thread_id))
    return {'status':result['status'],'review':result.get('review'),'messages':history(thread_id, limit=100)}

@app.post('/api/chat')
@rius.observe
def chat(req: ChatRequest, customer=Depends(customer_auth.current_customer)):
    thread = req.thread_id or str(uuid.uuid4())
    open_conversation(thread, customer)
    if req.thread_id:
        old = workflow.get_state({'configurable': {'thread_id': thread}})
        if old.interrupts:
            raise HTTPException(409,'Resolve pending human approval before sending another message.')
    try:
        validate(req.question)
    except ValueError as e:
        event(thread,'guardrail_blocked',{'reason':str(e)})
        refusal = 'لا أستطيع المساعدة في هذا الطلب.' if is_arabic(req.question) else 'I cannot help with that request.'
        return {'thread_id':thread,'status':'completed','answer':refusal}
    try:
        if customer:
            claim_conversation(thread, customer['email'])
            open_conversation(thread, customer)  # someone else may have claimed it first
        # Explicit facts are persisted in Postgres and Pinecone. Do not swallow vector errors.
        extracted = extract_facts(req.question)
        for key,value in extracted.items():
            upsert_fact(thread,key,value)
            save_fact(thread,key,value)
        message(thread,'user',req.question)
        workflow.invoke({'question':req.question,'thread_id':thread,'customer':customer['email'] if customer else ''},
                        config={'configurable':{'thread_id':thread}})
        result = view(thread)
        if result['status']=='completed': message(thread,'assistant',result['answer'])
        return customer_view(result)
    except HTTPException:
        raise
    except Exception as e:
        logging.getLogger(__name__).exception('Chat workflow failed')
        event(thread,'error',{'error_type':type(e).__name__,'message':str(e)[:300]})
        raise HTTPException(500,'Workflow failed; inspect server logs and /api/events/{thread_id}.')


# ---------- Reviewer ----------

@app.get('/review')
def review_page(request: Request): return templates.TemplateResponse(request, 'review.html', {})

@app.post('/api/review/login')
def login(req: LoginRequest, request: Request, response: Response):
    check_password(req.password, client_address(request))
    response.set_cookie(COOKIE, new_session(), max_age=SESSION_SECONDS, httponly=True, samesite='strict',
                        secure=request.url.scheme == 'https')
    return {'ok':True}

@app.post('/api/review/logout')
def logout(response: Response):
    response.delete_cookie(COOKIE)
    return {'ok':True}

@app.get('/api/review/desk', dependencies=REVIEWER)
def desk(): return review_desk()

@app.get('/api/review/case/{thread_id}', dependencies=REVIEWER)
def review_case(thread_id: str):
    # The approval is read from the paused workflow, so a reloaded page shows the same details.
    return {'approval':view(thread_id).get('approval'),'messages':history(thread_id, limit=100),
            'events':case_events(thread_id),'facts':facts(thread_id),'customer':conversation_owner(thread_id)}

@app.post('/api/approve', dependencies=REVIEWER)
@rius.observe
def approve(req: ApprovalRequest):
    state = workflow.get_state({'configurable':{'thread_id':req.thread_id}})
    if not state.interrupts: raise HTTPException(409,'No pending approval for this case')
    try:
        workflow.invoke(Command(resume={'approved':req.approved}),
                        config={'configurable':{'thread_id':req.thread_id}})
    except Exception:
        logging.getLogger(__name__).exception('Approval workflow failed')
        raise HTTPException(500,'Approval failed; inspect server logs.')
    result = view(req.thread_id)
    if result['status']=='completed': message(req.thread_id,'assistant',result['answer'])
    return result


@app.get('/api/events/{thread_id}', dependencies=REVIEWER)
def case_events(thread_id: str):
    with connect() as c:
        rows=c.execute('SELECT kind,detail,created_at FROM events WHERE thread_id=%s ORDER BY created_at',(thread_id,)).fetchall()
    return [{'kind':r['kind'],'detail':r['detail'],'created_at':r['created_at'].isoformat()} for r in rows]

@app.get('/api/health')
def health():
    return {'ok':workflow is not None,'index':settings.pinecone_index,'semantic_memory_namespace':'customer-memory'}

@app.get('/api/knowledge')
def knowledge():
    return {'documents':[{'id':d['id'],'title':d['title']} for d in policies()], 'source':'pinecone'}

@app.get('/api/memory/{thread_id}', dependencies=REVIEWER)
def memory_info(thread_id: str):
    return {'thread_id':thread_id,'facts':facts(thread_id),
            'namespace':'customer-memory','index':settings.pinecone_index}

@app.get('/api/refund-requests/{thread_id}', dependencies=REVIEWER)
def refund_requests(thread_id: str):
    with connect() as c:
        rows=c.execute('SELECT id,order_id,decision,amount,created_at,decided_at FROM refund_requests WHERE thread_id=%s ORDER BY created_at DESC',(thread_id,)).fetchall()
    return [{'id':str(r['id']),'order_id':r['order_id'],'decision':r['decision'],'amount':float(r['amount']),'created_at':r['created_at'].isoformat(),'decided_at':r['decided_at'].isoformat() if r['decided_at'] else None} for r in rows]
