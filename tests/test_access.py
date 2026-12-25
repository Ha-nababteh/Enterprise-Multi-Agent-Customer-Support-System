"""Customers must never see internal data or decide a refund."""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.services import customer_auth, reviewer_auth

THREAD = 'a-long-unguessable-thread-id'
APPROVAL = {'type': 'refund_approval', 'order_id': 'ORD-1008', 'amount': 89.0, 'order_status': 'Processing',
            'policies': [{'title': 'Cancellation policy', 'text': 'internal'}], 'guidance': 'processing'}


class PausedWorkflow:
    """Stands in for a workflow that is waiting for a reviewer."""
    def __init__(self): self.resumed = []; self.waiting = True; self.owner = None
    def get_state(self, config):
        return SimpleNamespace(interrupts=[SimpleNamespace(value=APPROVAL)] if self.waiting else [], values={'answer': 'Done'})
    def invoke(self, command, config): self.resumed.append(command.resume); self.waiting = False


@pytest.fixture
def workflow(monkeypatch):
    fake = PausedWorkflow()
    monkeypatch.setattr(main, 'workflow', fake)
    monkeypatch.setattr(main, 'message', lambda *a: None)
    monkeypatch.setattr(main, 'history', lambda *a, **k: [{'role': 'user', 'content': 'cancel it'}])
    monkeypatch.setattr(main, 'review_desk', lambda: {'pending': [], 'conversations': [], 'orders': []})
    monkeypatch.setattr(reviewer_auth.settings, 'reviewer_password', 'correct horse')
    monkeypatch.setattr(main, 'conversation_owner', lambda thread: fake.owner)
    monkeypatch.setattr(main, 'claim_conversation', lambda *a: None)
    reviewer_auth.limiter.failures.clear()
    customer_auth.limiter.failures.clear()
    main.app.dependency_overrides.clear()
    return fake


@pytest.fixture
def client(workflow): return TestClient(main.app)  # no "with": startup would connect to the real services


def sign_in(client, password='correct horse'): return client.post('/api/review/login', json={'password': password})


@pytest.mark.parametrize('path', ['/api/review/desk', f'/api/review/case/{THREAD}', f'/api/events/{THREAD}',
                                  f'/api/memory/{THREAD}', f'/api/refund-requests/{THREAD}'])
def test_internal_data_needs_a_reviewer(client, path):
    assert client.get(path).status_code == 401


def test_customer_cannot_approve(client, workflow):
    assert client.post('/api/approve', json={'thread_id': THREAD, 'approved': True}).status_code == 401
    assert workflow.resumed == []


def test_customer_sees_the_review_but_not_the_advice(client):
    data = client.get(f'/api/conversation/{THREAD}').json()
    assert data['status'] == 'under_review'
    assert data['review'] == {'order_id': 'ORD-1008', 'amount': 89.0}
    assert 'internal' not in str(data) and 'guidance' not in str(data)


def test_reviewer_can_decide_once(client, workflow):
    assert sign_in(client).status_code == 200
    assert client.get('/api/review/desk').status_code == 200
    assert client.post('/api/approve', json={'thread_id': THREAD, 'approved': False}).status_code == 200
    assert workflow.resumed == [{'approved': False}]
    assert client.post('/api/approve', json={'thread_id': THREAD, 'approved': True}).status_code == 409


def test_sign_out_ends_access(client):
    sign_in(client)
    client.post('/api/review/logout')
    assert client.get('/api/review/desk').status_code == 401


def test_session_cookie_is_protected(client):
    cookie = sign_in(client).headers['set-cookie'].lower()
    assert 'httponly' in cookie and 'samesite=strict' in cookie


@pytest.mark.parametrize('token', ['', 'x', '9999999999', '9999999999.', '9999999999.abc', '٩٩.abc'])
def test_forged_sessions_are_refused(workflow, token):
    assert not reviewer_auth.valid_session(token)


def test_expired_and_old_password_sessions_are_refused(workflow, monkeypatch):
    token = reviewer_auth.new_session()
    assert reviewer_auth.valid_session(token)
    monkeypatch.setattr(reviewer_auth.settings, 'reviewer_password', 'changed')
    assert not reviewer_auth.valid_session(token)
    assert not reviewer_auth.valid_session(f'1.{reviewer_auth._sign(1)}')


def test_wrong_passwords_are_limited(client):
    assert [sign_in(client, 'guess').status_code for _ in range(6)] == [401] * 5 + [429]
    assert sign_in(client).status_code == 429


def test_no_password_means_nobody_gets_in(client, monkeypatch):
    monkeypatch.setattr(reviewer_auth.settings, 'reviewer_password', '')
    assert sign_in(client, '').status_code == 503
    assert not reviewer_auth.valid_session(reviewer_auth.new_session())


def test_short_conversation_ids_are_refused(client):
    assert client.post('/api/chat', json={'question': 'hi', 'thread_id': '1'}).status_code == 422


def as_customer(email): main.app.dependency_overrides[customer_auth.current_customer] = lambda: email and {'email': email, 'name': 'Test', 'name_ar': 'Test'}


@pytest.mark.parametrize('email, status', [('sara@example.com', 200), ('omar@example.com', 404), (None, 404)])
def test_a_customer_conversation_is_private(client, workflow, email, status):
    workflow.owner = {'email': 'sara@example.com'}
    as_customer(email)
    assert client.get(f'/api/conversation/{THREAD}').status_code == status
    if status == 404:
        assert client.post('/api/chat', json={'question': 'hi', 'thread_id': THREAD}).status_code == 404


def test_customer_sign_in_needs_a_configured_password(client, monkeypatch):
    monkeypatch.setattr(customer_auth.settings, 'demo_customer_password', '')
    assert client.post('/api/login', json={'email': 'sara@example.com', 'password': ''}).status_code == 503


def test_password_hashes_are_salted():
    first, second = customer_auth.hash_password('secret'), customer_auth.hash_password('secret')
    assert first != second and 'secret' not in first
    assert customer_auth.password_matches('secret', first) and not customer_auth.password_matches('other', first)
