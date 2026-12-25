"""Arabic support: detection, spelling normalization and order-number parsing."""
import re

_ARABIC = re.compile(r'[\u0621-\u064A]')
_MARKS = re.compile(r'[\u064B-\u0652\u0670\u0640]')  # diacritics and tatweel
_LETTERS = str.maketrans({'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ى': 'ي', 'ة': 'ه'})
_DIGITS = str.maketrans('٠١٢٣٤٥٦٧٨٩', '0123456789')

# No \b before ORD: Arabic prefixes attach directly to it, as in "لORD-1002".
_ORDER = re.compile(r'(?<![a-z])ORD[- ]?(\d{4})(?!\d)', re.I)
_ORDER_AR = re.compile(r'(?:طلب|اوردر)\w*\s+(?:رقم\w*\s+)?#?(\d{4})(?!\d)')

def is_arabic(text):
    return bool(_ARABIC.search(text))

def normalize(text):
    """Lowercase and unify Arabic spelling variants. For matching only, not display."""
    return _MARKS.sub('', text).translate(_LETTERS).translate(_DIGITS).lower()

def find_order_id(text):
    text = normalize(text)
    m = _ORDER.search(text) or _ORDER_AR.search(text)
    return 'ORD-' + m.group(1) if m else ''
