"""Offline checks for routing, language handling and the refund step."""
import pytest

import app.agents.workflow as wf
from app.services.language import find_order_id, is_arabic


@pytest.fixture(autouse=True)
def no_events(monkeypatch): monkeypatch.setattr(wf, 'event', lambda *a: None)


@pytest.mark.parametrize('label, expected', [('policy', 'policy'), (' Refund.\n', 'refund'), ('**status**', 'status')])
def test_model_label_is_used(monkeypatch, label, expected):
    monkeypatch.setattr(wf, 'respond', lambda *a: label)
    assert wf.classify_with_model('anything') == expected


def test_unclear_label_falls_back_to_keywords(monkeypatch):
    monkeypatch.setattr(wf, 'respond', lambda *a: 'I am not sure')
    assert wf.classify_with_model('Where is ORD-1003?') == 'status'


def test_order_numbers_and_language():
    assert find_order_id('where is ord-1003') == 'ORD-1003'
    assert is_arabic('وين طلبي ORD-1003') and not is_arabic('Where is ORD-1003?')


@pytest.mark.parametrize('order, decision', [({'refunded': True, 'delivered': False}, 'already_refunded'),
                                             ({'refunded': False, 'delivered': True}, 'needs_return_review')])
def test_these_orders_never_reach_a_reviewer(order, decision):
    assert wf.approval_agent({'order': order, 'order_id': 'ORD-1', 'thread_id': 't'}) == {'decision': decision}


@pytest.mark.parametrize('intent, order, path', [
    ('status', {}, ['order_agent', 'answer_agent']), ('refund', {'id': 1}, ['order_agent', 'policy_agent', 'approval_agent']),
    ('refund', None, ['order_agent', 'answer_agent']), ('general', None, ['answer_agent'])])
def test_paths_through_the_agents(intent, order, path):
    state = {'intent': intent, 'order': order}
    steps = [wf.route(state)]
    if steps[-1] == 'order_agent': steps.append(wf.after_order(state))
    if steps[-1] == 'policy_agent': steps.append(wf.after_policy(state))
    assert steps == path


def test_every_policy_question_uses_the_rewritten_question(monkeypatch):
    seen = []
    monkeypatch.setattr(wf, 'history', lambda *a, **k: [])
    monkeypatch.setattr(wf, 'respond', lambda *a: 'What is the cancellation policy?')
    monkeypatch.setattr(wf, 'search_policies', lambda q: seen.append(q) or ['Title\nBody'])
    wf.policy_agent({'question': 'شو السياسة؟', 'intent': 'policy', 'thread_id': 't'})
    assert seen == ['What is the cancellation policy?']


def test_guests_never_reach_the_order_table(monkeypatch):
    monkeypatch.setattr(wf, 'get_order', lambda *a: pytest.fail('looked up an order for a guest'))
    result = wf.order_agent({'order_id': 'ORD-1008', 'thread_id': 't', 'customer': ''})
    assert result == {'needs_sign_in': True}


def test_orders_are_looked_up_for_the_signed_in_customer_only(monkeypatch):
    seen = []
    monkeypatch.setattr(wf, 'get_order', lambda *a: seen.append(a))
    wf.order_agent({'order_id': 'ORD-1008', 'thread_id': 't', 'customer': 'omar@example.com'})
    assert seen == [('ORD-1008', 'omar@example.com')]
