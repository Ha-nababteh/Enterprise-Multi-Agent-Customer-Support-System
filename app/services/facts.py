"""Extract explicit personal facts. Store only user-declared facts, never model guesses."""
import re
from app.services.language import find_order_id, normalize

PATTERNS = [
    ('name', r'\bmy name is\s+([a-z][a-z -]{0,35}?)(?=\s+and\b|[.,!?]|$)'),
    ('favorite_programming_language', r'\bmy favou?rite programming language is\s+([a-z+#.0-9-]+)'),
    ('favorite_programming_language', r'\b(?:i prefer|i now prefer|i prefer using)\s+(python|java|javascript|typescript|go|rust|c\+\+|c#)\b'),
    ('notification_preference', r'\bi prefer\s+(email|sms|text|phone)\s+notifications?'),
    # Arabic: one name word, and never the question "what is my name?".
    ('name', r'(?<!شو )(?<!ما )(?<!هو )(?<!ايش )(?<!وش )[اإ]سمي\s+(?:هو\s+)?(?!(?:ايه|إيه|ايش|شو|هو)(?!\w))((?:عبد |أبو |ابو )?[\u0621-\u064Aa-z]+)'),
    ('favorite_programming_language', r'(?:بفضل|[أا]فضل|لغتي المفضل[ةه](?: هي)?)\s+(python|java|javascript|typescript|go|rust|بايثون|جافا سكريبت|جافا)(?!\w)'),
]
_LANGUAGES_AR = {'بايثون': 'Python', 'جافا': 'Java', 'جافا سكريبت': 'JavaScript'}

_MEMORY_AR = re.compile(r'(?:شو|ما|ما هو|ايش|وش|تعرف|بتعرف|تذكر|تتذكر|بتتذكر|فاكر)\s+(?:هو\s+)?(?:اسمي|رقم طلبي|لغتي)'
    r'|اسمي (?:ايه|ايش|شو)|(?:تعرف|بتعرف|تتذكر|بتتذكر|تذكر) عني|(?:حكيتلك|قلتلك|قلت لك|اخبرتك)|لخص\w* (?:ال)?محادث')

def extract_facts(text):
    found = {}
    for key, pattern in PATTERNS:
        m = re.search(pattern, text, re.I)
        if m:
            value = m.group(1).strip().rstrip('.,!?')
            found[key] = _LANGUAGES_AR.get(value, value)
    order_id = find_order_id(text)
    if order_id: found['order_id'] = order_id
    return found

def memory_question(q):
    if _MEMORY_AR.search(normalize(q)): return True
    low = q.lower()
    return any(x in low for x in ('what is my name', "what's my name", 'what was my name',
        'what is my favorite', 'what is my favourite', 'what programming language',
        'what language do i prefer', 'what did i tell you', 'what was my order number',
        'what is my order number', 'remember about me', 'remember my', 'summarize our conversation',
        'summarise our conversation', 'what did we discuss', 'what do you know about me'))
