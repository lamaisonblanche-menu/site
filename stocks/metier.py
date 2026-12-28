"""Règles métier du logiciel de stocks La Maison Blanche (voir conventions dans stockdb.py)."""
import os
import base64, hashlib, hmac, json, re, secrets
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import stockdb as D
from stockdb import rows, one, val, now, audit, SERVICES, STD_UNITS

OPEN_REQUEST = ("brouillon", "soumise", "a_corriger", "approuvee", "partiellement_payee")
PAY_MODES = ("especes", "cheque", "virement", "autre")
ISSUE_KINDS = {"sortie": "Sortie vers service", "retour_service": "Retour d'un service", "perte": "Perte / casse", "retour_fournisseur": "Retour fournisseur"}


class Err(Exception):
    def __init__(self, msg, status=400, code=None, extra=None):
        super().__init__(msg); self.status = status; self.code = code; self.extra = extra or {}


# ---------------------------------------------------------------- saisie
def dec(x, name, maxdp):
    if isinstance(x, bool) or x is None: raise Err(f"{name} : valeur manquante")
    s = str(x).strip().replace(" ", "").replace(" ", "").replace(",", ".")
    try: d = Decimal(s)
    except InvalidOperation: raise Err(f"{name} : nombre invalide")
    if not d.is_finite(): raise Err(f"{name} : nombre invalide")
    if -d.as_tuple().exponent > maxdp and d != d.quantize(Decimal(1).scaleb(-maxdp)): raise Err(f"{name} : {maxdp} décimales maximum")
    return d


def qty_milli(x, name="Quantité", allow_zero=False):
    d = dec(x, name, 3)
    if d < 0 or (d == 0 and not allow_zero) or d >= Decimal(10) ** 9: raise Err(f"{name} : doit être supérieure à 0")
    return d


def money(x, name="Montant", allow_zero=False):
    """DA (2 décimales max) -> centimes."""
    d = dec(x, name, 2)
    if d < 0 or (d == 0 and not allow_zero) or d >= Decimal(10) ** 11: raise Err(f"{name} : montant invalide")
    return int((d * 100).to_integral_value(ROUND_HALF_UP))


def text(d, k, maxlen=120, required=True, label=None):
    v = d.get(k)
    v = "" if v is None else str(v).strip()
    if required and not v: raise Err(f"{label or k} : champ obligatoire")
    if len(v) > maxlen: raise Err(f"{label or k} : {maxlen} caractères maximum")
    return v


def intid(d, k, label=None, required=True):
    v = d.get(k)
    if v in (None, "") and not required: return None
    try:
        i = int(str(v))
        if i <= 0 or str(i) != str(v).strip(): raise ValueError
        return i
    except (ValueError, TypeError): raise Err(f"{label or k} : identifiant invalide")


def day(d, k, label=None, required=True, default=None):
    v = d.get(k) or default
    if not v:
        if required: raise Err(f"{label or k} : date obligatoire")
        return None
    try: return date.fromisoformat(str(v)[:10]).isoformat()
    except ValueError: raise Err(f"{label or k} : date invalide")


def uid(d):
    v = d.get("client_uid")
    if v is None: return None
    v = str(v)
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", v): raise Err("Identifiant de saisie invalide")
    return v


def number_key(s):
    s = re.sub(r"[^0-9A-Z]", "", s.upper())
    return re.sub(r"(?<!\d)0+(?=\d)", "", s)


def need(u, role):
    if u["role"] != role:
        raise Err("Réservé à la direction" if role == "direction" else "Réservé au magasinier", 403)


def existing(c, table, cu):
    if cu:
        r = one(c, f"SELECT id FROM {table} WHERE client_uid=?", (cu,))
        if r: return {"id": r["id"], "deja_enregistre": True}
    return None


def fmt_da(centimes):
    v = Decimal(centimes) / 100
    s = f"{v:,.2f}".replace(",", " ").replace(".", ",")
    return (s[:-3] if s.endswith(",00") else s) + " DA"


def fmt_qty(milli, unit=""):
    v = Decimal(milli) / 1000
    s = f"{v:,.3f}".rstrip("0").rstrip(".").replace(",", " ").replace(".", ",")
    return s + (" " + unit if unit else "")


# ---------------------------------------------------------------- comptes
def hashpass(pw, salt):
    return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 310000).hex()


def check_password_strength(pw):
    if len(pw) < 10: raise Err("Mot de passe : 10 caractères minimum")
    if pw.isdigit() or pw.isalpha() or len(set(pw)) < 5: raise Err("Mot de passe trop simple : mélangez lettres et chiffres")


def create_user(c, username, display, role, pw, must_change=False):
    if not re.fullmatch(r"[a-zA-Z0-9._-]{3,40}", username or ""): raise Err("Identifiant : 3 à 40 lettres/chiffres sans espace")
    if role not in ("magasinier", "direction"): raise Err("Rôle invalide")
    check_password_strength(pw)
    if one(c, "SELECT id FROM users WHERE username=?", (username,)): raise Err("Cet identifiant existe déjà", 409)
    salt = secrets.token_hex(16)
    c.execute("INSERT INTO users(username,display_name,role,salt,password_hash,must_change,created_at) VALUES(?,?,?,?,?,?,?)",
              (username, display or username, role, salt, hashpass(pw, salt), 1 if must_change else 0, now()))
    return val(c, "SELECT last_insert_rowid()")


def authenticate(c, username, pw):
    u = one(c, "SELECT * FROM users WHERE username=?", (username,))
    fake = "00" * 16
    h = hashpass(pw, u["salt"] if u else fake)
    if not u or not hmac.compare_digest(h, u["password_hash"]) or not u["active"]: return None
    return u


def new_session(c, user_id, ip):
    token = secrets.token_urlsafe(32)
    hours = int(D.setting(c, "session_hours") or 12)
    exp = (datetime.now() + timedelta(hours=hours)).strftime("%Y-%m-%d %H:%M:%S")
    c.execute("DELETE FROM sessions WHERE expires_at<?", (now(),))
    c.execute("INSERT INTO sessions(token_hash,user_id,created_at,expires_at,last_seen,ip) VALUES(?,?,?,?,?,?)",
              (hashlib.sha256(token.encode()).hexdigest(), user_id, now(), exp, now(), ip))
    return token


def session_user(c, token):
    if not token: return None
    th = hashlib.sha256(token.encode()).hexdigest()
    s = one(c, "SELECT s.*,u.id uid,u.username,u.display_name,u.role,u.active,u.must_change FROM sessions s JOIN users u ON u.id=s.user_id WHERE token_hash=?", (th,))
    if not s or s["expires_at"] < now() or not s["active"]: return None
    return {"id": s["uid"], "username": s["username"], "display_name": s["display_name"], "role": s["role"], "must_change": s["must_change"], "token_hash": th}


def change_password(c, u, d):
    me = one(c, "SELECT * FROM users WHERE id=?", (u["id"],))
    if not hmac.compare_digest(hashpass(str(d.get("old", "")), me["salt"]), me["password_hash"]): raise Err("Ancien mot de passe incorrect", 403)
    pw = str(d.get("new", "")); check_password_strength(pw)
    salt = secrets.token_hex(16)
    c.execute("UPDATE users SET salt=?,password_hash=?,must_change=0 WHERE id=?", (salt, hashpass(pw, salt), u["id"]))
    c.execute("DELETE FROM sessions WHERE user_id=? AND token_hash<>?", (u["id"], u["token_hash"]))
    audit(c, u["id"], "mot_de_passe_change", "user", u["id"])
    return {"ok": True}


UNLOCK_HOOK = None  # fourni par server.py : débloque le compte après un nouveau mot de passe

def admin_user(c, u, d):
    need(u, "direction")
    action = d.get("action")
    if action == "creer":
        i = create_user(c, text(d, "username", 40, label="Identifiant"), text(d, "display_name", 60, label="Nom"),
                        d.get("role"), str(d.get("password", "")), must_change=True)
        audit(c, u["id"], "compte_cree", "user", i, {"username": d.get("username"), "role": d.get("role")})
        return {"id": i}
    uid_ = intid(d, "user_id")
    target = one(c, "SELECT * FROM users WHERE id=?", (uid_,))
    if not target: raise Err("Compte inconnu", 404)
    if action == "mot_de_passe":
        pw = str(d.get("password", "")); check_password_strength(pw); salt = secrets.token_hex(16)
        c.execute("UPDATE users SET salt=?,password_hash=?,must_change=1 WHERE id=?", (salt, hashpass(pw, salt), uid_))
        c.execute("DELETE FROM sessions WHERE user_id=?", (uid_,))
        if UNLOCK_HOOK: UNLOCK_HOOK(target["username"])
    elif action in ("desactiver", "activer"):
        if uid_ == u["id"]: raise Err("Vous ne pouvez pas désactiver votre propre compte")
        if action == "desactiver" and target["role"] == "direction" and val(c, "SELECT COUNT(*) FROM users WHERE role='direction' AND active=1") <= 1:
            raise Err("Il doit rester au moins un compte direction actif")
        c.execute("UPDATE users SET active=? WHERE id=?", (1 if action == "activer" else 0, uid_))
        c.execute("DELETE FROM sessions WHERE user_id=?", (uid_,))
    else: raise Err("Action inconnue")
    audit(c, u["id"], "compte_" + action, "user", uid_)
    return {"ok": True}


# ---------------------------------------------------------------- référentiel
def save_supplier(c, u, d):
    name = text(d, "name", 100, label="Nom du fournisseur")
    vals = (name, text(d, "contact", 100, False), text(d, "phone", 40, False), text(d, "notes", 500, False), 0 if d.get("active") is False else 1)
    sid = intid(d, "id", required=False)
    try:
        if sid:
            if not one(c, "SELECT id FROM suppliers WHERE id=?", (sid,)): raise Err("Fournisseur inconnu", 404)
            c.execute("UPDATE suppliers SET name=?,contact=?,phone=?,notes=?,active=? WHERE id=?", vals + (sid,))
        else:
            ina = one(c, "SELECT id FROM suppliers WHERE name=? AND active=0", (name,))
            if ina:
                sid = ina["id"]; c.execute("UPDATE suppliers SET name=?,contact=?,phone=?,notes=?,active=1 WHERE id=?", vals[:4] + (sid,))
            else:
                c.execute("INSERT INTO suppliers(name,contact,phone,notes,active,created_at) VALUES(?,?,?,?,?,?)", vals + (now(),))
                sid = val(c, "SELECT last_insert_rowid()")
    except D.sqlite3.IntegrityError: raise Err("Un fournisseur porte déjà ce nom", 409)
    audit(c, u["id"], "fournisseur_enregistre", "supplier", sid, {"name": name})
    return {"id": sid}


def save_item(c, u, d):
    name = text(d, "name", 100, label="Nom de l'article")
    iid = intid(d, "id", required=False)
    base = d.get("base_unit")
    if base not in D.BASE_UNITS: raise Err("Unité de base : kg, L ou u")
    min_qty = int(qty_milli(d.get("min_qty") or 0, "Seuil d'alerte", allow_zero=True) * 1000)
    vals = (name, text(d, "category", 60, False), min_qty, text(d, "location", 60, False), 0 if d.get("active") is False else 1)
    units = d.get("units") or []
    if not isinstance(units, list) or len(units) > 20: raise Err("Conditionnements invalides")
    clean = []
    for x in units:
        n = text(x, "name", 30, label="Nom du conditionnement")
        if n in STD_UNITS[base] or any(n.lower() == k.lower() for k in sum((list(v) for v in STD_UNITS.values()), [])):
            raise Err(f"« {n} » est une unité standard : inutile de la déclarer")
        clean.append((n, float(qty_milli(x.get("factor"), f"Contenu de « {n} »"))))
    if len({n.lower() for n, _ in clean}) != len(clean): raise Err("Conditionnement en double")
    try:
        if iid:
            cur = one(c, "SELECT * FROM items WHERE id=?", (iid,))
            if not cur: raise Err("Article inconnu", 404)
            if cur["base_unit"] != base and val(c, "SELECT COUNT(*) FROM stock_movements WHERE item_id=?", (iid,)):
                raise Err("Unité de base non modifiable : l'article a déjà des mouvements")
            c.execute("UPDATE items SET name=?,category=?,min_qty=?,location=?,active=?,base_unit=? WHERE id=?", vals + (base, iid))
            used = {r["unit_name"].lower() for r in rows(c, "SELECT DISTINCT unit_name FROM receipt_lines WHERE item_id=?", (iid,))}
            old = {r["name"].lower(): r["factor"] for r in rows(c, "SELECT name,factor FROM item_units WHERE item_id=?", (iid,))}
            for n, f in old.items():
                if n in used and not any(n == k.lower() and abs(f - v) < 1e-9 for k, v in clean):
                    raise Err(f"Le conditionnement « {n} » a déjà servi : il ne peut être ni supprimé ni modifié")
            c.execute("DELETE FROM item_units WHERE item_id=?", (iid,))
        else:
            if d.get("reprendre_existant"):  # article créé hors ligne : si le nom existe déjà (créé ailleurs entre-temps), on reprend celui-là
                ex = one(c, "SELECT id,base_unit FROM items WHERE name=? AND active=1", (name,))
                if ex and ex["base_unit"] == base: return {"id": ex["id"], "deja_enregistre": True}
            ina = one(c, "SELECT * FROM items WHERE name=? AND active=0", (name,))
            if ina:  # article retiré de la liste (1.8.0) : on le remet au lieu de refuser le nom
                if ina["base_unit"] != base and val(c, "SELECT COUNT(*) FROM stock_movements WHERE item_id=?", (ina["id"],)):
                    raise Err("Cet article existait déjà avec une autre unité : réactivez-le dans Articles")
                iid = ina["id"]
                c.execute("UPDATE items SET name=?,category=?,min_qty=?,location=?,active=1,base_unit=? WHERE id=?", vals[:4] + (base, iid))
                c.execute("DELETE FROM item_units WHERE item_id=?", (iid,))
            else:
                c.execute("INSERT INTO items(name,category,min_qty,location,active,base_unit,created_at) VALUES(?,?,?,?,?,?,?)", vals + (base, now()))
                iid = val(c, "SELECT last_insert_rowid()")
        for n, f in clean:
            c.execute("INSERT INTO item_units(item_id,name,factor) VALUES(?,?,?)", (iid, n, f))
    except D.sqlite3.IntegrityError: raise Err("Un article porte déjà ce nom", 409)
    audit(c, u["id"], "article_enregistre", "item", iid, {"name": name, "base_unit": base, "units": clean})
    return {"id": iid}


FOURNISSEURS_INITIAUX = ["Cité Hayat", "Boucherie Mohamed", "Boucherie Tizi", "Asiatique", "Saumon fumé", "Okka Abdelaziz (poissonnier)",
                         "Boustane fruits et légumes", "Boulangerie", "Burrata", "Louda sirop", "Supérette", "Fontaine fraîche", "Achat resto",
                         "Cotex", "Pressing", "Prestations", "Divers matériel", "Divers"]


def import_fournisseurs(c):
    """Fournisseurs habituels du restaurant, ajoutés une seule fois (ceux qui existent déjà ne sont pas touchés)."""
    key = "fournisseurs_initiaux_v1"
    if val(c, "SELECT value FROM settings WHERE key=?", (key,)): return 0
    n = 0
    for name in FOURNISSEURS_INITIAUX:
        if one(c, "SELECT id FROM suppliers WHERE name=?", (name,)): continue
        notes = "Achats divers (bons sans article de stock)" if name.startswith("Divers") else ""
        c.execute("INSERT INTO suppliers(name,contact,phone,notes,active,created_at) VALUES(?,'','',?,1,?)", (name, notes, now()))
        n += 1
    c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", (key, now()))
    audit(c, None, "fournisseurs_importes", "supplier", None, {"fournisseurs": n})
    return n


def nettoyage_v18(c, path):
    """Une seule fois (1.8.0, demande du gérant) : 1) retire de la liste les articles du catalogue de départ
    qui n'ont jamais servi (aucun bon, mouvement ni inventaire, stock 0, pas modifiés à la main) — ils restent
    en base, désactivés, et reviennent tout seuls si le magasinier les recrée ; 2) « Babacé » s'appelle « Babassi »."""
    import json, unicodedata
    from pathlib import Path
    key = "nettoyage_v18"
    if val(c, "SELECT value FROM settings WHERE key=?", (key,)): return {}
    noms = set()
    if Path(path).exists():
        noms = {str(x.get("name", "")).strip().lower() for x in json.loads(Path(path).read_text(encoding="utf-8"))}
    retires = []
    for it in rows(c, "SELECT * FROM items WHERE active=1"):
        if it["name"].strip().lower() not in noms or it["qty"] or it["value"] or it["min_qty"] or it["location"]: continue
        if val(c, "SELECT 1 FROM receipt_lines WHERE item_id=? LIMIT 1", (it["id"],)): continue
        if val(c, "SELECT 1 FROM stock_movements WHERE item_id=? LIMIT 1", (it["id"],)): continue
        if val(c, "SELECT 1 FROM inventory_lines WHERE item_id=? LIMIT 1", (it["id"],)): continue
        if val(c, "SELECT 1 FROM item_units WHERE item_id=? LIMIT 1", (it["id"],)): continue
        if val(c, "SELECT 1 FROM audit_log WHERE action='article_enregistre' AND entity='item' AND entity_id=? LIMIT 1", (it["id"],)): continue
        c.execute("UPDATE items SET active=0 WHERE id=?", (it["id"],)); retires.append(it["name"])
    plat = lambda t: "".join(ch for ch in unicodedata.normalize("NFD", t.lower()) if unicodedata.category(ch) != "Mn")
    renommes = []
    for s in rows(c, "SELECT id,name FROM suppliers"):
        if plat(s["name"]).strip() in ("babace", "babasse", "babacee") and not one(c, "SELECT id FROM suppliers WHERE name='Babassi'"):
            c.execute("UPDATE suppliers SET name='Babassi' WHERE id=?", (s["id"],)); renommes.append(s["name"] + " -> Babassi")
    c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", (key, now()))
    audit(c, None, "nettoyage_liste", "item", None, {"articles_retires": len(retires), "fournisseurs_renommes": renommes})
    return {"retires": retires, "renommes": renommes}


def import_catalogue(c, path):
    """Catalogue de départ (articles sans quantité), importé une seule fois. Les articles déjà présents ne sont pas touchés."""
    import json
    from pathlib import Path
    key = "catalogue_initial_v1"
    if val(c, "SELECT value FROM settings WHERE key=?", (key,)) or not Path(path).exists(): return 0
    n = 0
    for x in json.loads(Path(path).read_text(encoding="utf-8")):
        name = str(x.get("name", "")).strip()[:100]; base = x.get("base_unit")
        if not name or base not in D.BASE_UNITS or one(c, "SELECT id FROM items WHERE name=?", (name,)): continue
        c.execute("INSERT INTO items(name,category,min_qty,location,active,base_unit,created_at) VALUES(?,?,0,'',1,?,?)",
                  (name, str(x.get("category", ""))[:60], base, now()))
        n += 1
    c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", (key, now()))
    audit(c, None, "catalogue_importe", "item", None, {"articles": n})
    return n


def unit_factor(c, item, unit):
    unit = (unit or item["base_unit"]).strip()
    std = STD_UNITS[item["base_unit"]]
    for k, f in std.items():
        if k.lower() == unit.lower(): return k, Decimal(str(f))
    r = one(c, "SELECT name,factor FROM item_units WHERE item_id=? AND name=?", (item["id"], unit))
    if r: return r["name"], Decimal(str(r["factor"]))
    raise Err(f"Unité « {unit} » non prévue pour {item['name']}")


def get_item(c, iid, active_only=True):
    it = one(c, "SELECT * FROM items WHERE id=?", (iid,))
    if not it: raise Err("Article inconnu", 404)
    if active_only and not it["active"]: raise Err(f"Article désactivé : {it['name']}")
    return it


def to_base(c, item, q, unit):
    name, f = unit_factor(c, item, unit)
    dq = qty_milli(q)
    milli = (dq * f * 1000).to_integral_value(ROUND_HALF_UP)
    if milli <= 0: raise Err(f"Quantité trop petite pour {item['name']}")
    return name, f, dq, int(milli)


# ---------------------------------------------------------------- mouvements (CUMP)
def move(c, u, item_id, kind, qty, value=None, service=None, ref_type="", ref_id=0, allow_clamp=False):
    """qty signé en millièmes. value signé en centimes ; None = valorisé au coût moyen pondéré."""
    it = one(c, "SELECT * FROM items WHERE id=?", (item_id,))
    q0, v0 = it["qty"], it["value"]
    avg = (v0 / q0) if q0 > 0 else (it["last_cost"] / 1000.0)
    if qty < 0:
        if q0 + qty < 0:
            if not allow_clamp:
                raise Err(f"Stock insuffisant pour {it['name']} : disponible {fmt_qty(q0, it['base_unit'])}, demandé {fmt_qty(-qty, it['base_unit'])}", 409, "stock_insuffisant")
            qty = -q0
            if qty == 0: return 0
        if value is None:
            value = -v0 if q0 + qty == 0 else -int(round(v0 * (-qty) / q0))
        else:
            value = -min(-value, v0)
            if q0 + qty == 0: value = -v0
    else:
        if value is None: value = int(round(avg * qty))
    q1, v1 = q0 + qty, v0 + value
    if q1 == 0: v1 = 0
    unit_cost = abs(value) / abs(qty) * 1000 if qty else 0  # centimes par unité de base
    upd_last = ", last_cost=?" if kind == "reception" else ""
    args = [q1, v1] + ([unit_cost] if kind == "reception" else []) + [item_id]
    c.execute(f"UPDATE items SET qty=?, value=?{upd_last} WHERE id=?", args)
    c.execute("INSERT INTO stock_movements(item_id,kind,qty,value,unit_cost,service,ref_type,ref_id,qty_after,value_after,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
              (item_id, kind, qty, value, unit_cost, service, ref_type, ref_id, q1, v1, u["id"], now()))
    return value


# ---------------------------------------------------------------- réceptions
def receipt_lines_input(c, lines, taux=None):
    if not isinstance(lines, list) or not lines: raise Err("Ajoutez au moins un article")
    if len(lines) > 200: raise Err("200 lignes maximum par bon")
    out = []
    for i, x in enumerate(lines, 1):
        if not isinstance(x, dict): raise Err(f"Ligne {i} invalide")
        it = get_item(c, intid(x, "item_id", f"Article ligne {i}"))
        uname, f, dq, milli = to_base(c, it, x.get("qty"), x.get("unit"))
        price = money(x.get("unit_price"), f"Prix ligne {i}", allow_zero=True)
        disc = dec(x.get("discount_pct") or 0, f"Remise ligne {i}", 2)
        if disc < 0 or disc >= 100: raise Err(f"Remise ligne {i} invalide")
        pdev = None
        if taux is not None:  # prix saisi en euros : converti en dinars au taux du bon
            pdev, price = price, int((Decimal(price) * taux).to_integral_value(ROUND_HALF_UP))
        total = int((dq * price * (1 - disc / 100)).to_integral_value(ROUND_HALF_UP))
        tdev = int((dq * pdev * (1 - disc / 100)).to_integral_value(ROUND_HALF_UP)) if pdev is not None else None
        out.append(dict(item=it, unit=uname, factor=f, dq=dq, milli=milli, price=price, disc=disc, total=total, pdev=pdev, tdev=tdev))
    return out


def misc_lines_input(lines, taux=None):
    """Achat divers : lignes libres (désignation + montant), sans article ni mouvement de stock."""
    if not isinstance(lines, list) or not lines: raise Err("Ajoutez au moins une ligne (désignation et montant)")
    if len(lines) > 100: raise Err("Trop de lignes")
    out = []
    for i, x in enumerate(lines, 1):
        if not isinstance(x, dict): raise Err(f"Ligne {i} invalide")
        a = money(x.get("amount"), f"Montant ligne {i}")
        out.append(dict(label=text(x, "label", 120, label=f"Désignation ligne {i}"), amount=a if taux is None else int((Decimal(a) * taux).to_integral_value(ROUND_HALF_UP)),
                        adev=None if taux is None else a))
    return out


def duplicate_check(c, table, supplier, key, total, doc_date, d, label):
    if one(c, f"SELECT id FROM {table} WHERE supplier_id=? AND number_key=? AND status IN ('validee','active')", (supplier, key)):
        raise Err(f"Doublon : ce {label} existe déjà pour ce fournisseur", 409, "doublon")
    col = "total" if table == "receipts" else "amount"
    near = rows(c, f"SELECT id,number,doc_date FROM {table} WHERE supplier_id=? AND {col}=? AND status IN ('validee','active') AND ABS(julianday(doc_date)-julianday(?))<=3", (supplier, total, doc_date))
    if near:  # v1.7.0 : plus bloquant, simplement signalé sur la pièce
        reason = text(d, "duplicate_reason", 300, False) or ("Même fournisseur et même montant qu'une autre pièce à moins de 3 jours (n° " + ", ".join(n["number"] for n in near) + ")")[:300]
        if False:
            raise Err(f"Doublon probable : même fournisseur, même montant ({fmt_da(total)}) à moins de 3 jours — n° " + ", ".join(n["number"] for n in near) +
                      ". Confirmez en indiquant la raison.", 409, "doublon_probable", {"similaires": near})
        return reason
    return None


FOURNISSEUR_DIRECTION = "Achat direction (sans facture)"


def supplier_direction(c):
    s = one(c, "SELECT id FROM suppliers WHERE name=?", (FOURNISSEUR_DIRECTION,))
    if s:
        c.execute("UPDATE suppliers SET active=1 WHERE id=?", (s["id"],)); return s["id"]
    c.execute("INSERT INTO suppliers(name,notes,created_at) VALUES(?,?,?)", (FOURNISSEUR_DIRECTION, "Achats payés par la direction, sans facture (hors demandes de paiement)", now()))
    return val(c, "SELECT last_insert_rowid()")


def create_receipt(c, u, d):
    need(u, "magasinier")
    ex = existing(c, "receipts", uid(d))
    if ex: return ex
    direction = d.get("paye_par") == "direction"
    jolie = d.get("paye_par") == "jolie_vue"  # v1.15.0 : payé avec l'argent Jolie Vue -> se déduit de cette caisse, ni facture ni dette
    credit = d.get("paye_par") == "credit"  # v1.12.0 : bon non payé (fournisseur payé plus tard) -> dette sans facture
    devise = "EUR" if d.get("devise") == "EUR" else "DA"
    taux = None
    if devise == "EUR":
        taux = dec(d.get("taux"), "Taux de l'euro", 4)
        if taux <= 0 or taux > 5000: raise Err("Taux de l'euro invalide (combien de DA pour 1 €)")
        c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('taux_euro',?)", (str(taux),))
    if direction and d.get("supplier_id") in (None, "", 0, "0"): d["supplier_id"] = supplier_direction(c)
    sup = intid(d, "supplier_id", "Fournisseur")
    s = one(c, "SELECT * FROM suppliers WHERE id=?", (sup,))
    if not s or not s["active"]: raise Err("Fournisseur inconnu ou désactivé")
    number = text(d, "number", 60, required=False, label="N° du bon"); key = number_key(number)
    if not key:  # n° facultatif (v1.7.0) : numéro automatique unique
        number = "SANS-N° " + datetime.now().strftime("%d/%m %H:%M:%S"); key = number_key(number) + "-" + (uid(d) or os.urandom(4).hex())[:8]
    doc_date = day(d, "doc_date", "Date du bon", required=False, default=date.today().isoformat())
    if doc_date > date.today().isoformat(): raise Err("La date du bon ne peut pas être dans le futur")
    divers = bool(d.get("divers"))
    if divers: misc, lines = misc_lines_input(d.get("misc_lines"), taux), []
    else: misc, lines = [], receipt_lines_input(c, d.get("lines"), taux)
    total = sum(x["total"] for x in lines) + sum(x["amount"] for x in misc)
    total_dev = (sum(x["tdev"] for x in lines) + sum(x["adev"] for x in misc)) if taux is not None else None
    dup = duplicate_check(c, "receipts", sup, key, total, doc_date, d, "bon")
    inv = d.get("invoice") if isinstance(d.get("invoice"), dict) and not direction and not jolie else None  # payé par la direction : jamais de facture ni de dette
    if credit and not inv: inv = {"number": number}  # le bon lui-même devient la dette (montant = total du bon)
    c.execute("INSERT INTO receipts(supplier_id,number,number_key,doc_date,status,total,notes,duplicate_reason,created_by,created_at,client_uid,divers,paye_par,devise,taux,total_devise) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              (sup, number, key, doc_date, "validee", total, text(d, "notes", 500, False), dup, u["id"], now(), uid(d), 1 if divers else 0,
               "direction" if direction else "jolie_vue" if jolie else ("credit" if credit else "magasinier"), devise, float(taux) if taux is not None else None, total_dev))
    rid = val(c, "SELECT last_insert_rowid()")
    for x in misc:
        c.execute("INSERT INTO receipt_misc_lines(receipt_id,label,amount,amount_devise) VALUES(?,?,?,?)", (rid, x["label"], x["amount"], x["adev"]))
    for x in lines:
        c.execute("INSERT INTO receipt_lines(receipt_id,item_id,qty_entered,unit_name,factor,qty,unit_price,discount_pct,total,unit_price_devise) VALUES(?,?,?,?,?,?,?,?,?,?)",
                  (rid, x["item"]["id"], float(x["dq"]), x["unit"], float(x["factor"]), x["milli"], x["price"], float(x["disc"]), x["total"], x["pdev"]))
        move(c, u, x["item"]["id"], "reception", x["milli"], x["total"], None, "reception", rid)
    audit(c, u["id"], "reception_validee", "receipt", rid, {"supplier": s["name"], "number": number, "total": total, "lignes": len(lines) + len(misc), "divers": divers, "doublon_force": dup,
                                                     "paye_par": "direction" if direction else "jolie_vue" if jolie else ("credit" if credit else "magasinier"), "devise": devise, "taux": str(taux) if taux else None, "total_devise": total_dev})
    out = {"id": rid, "total": total}
    if inv:  # le bon vaut facture
        amount = money(inv.get("amount"), "Montant de la facture") if inv.get("amount") not in (None, "") else total
        out["invoice_id"] = create_invoice(c, u, {"supplier_id": sup, "number": inv.get("number") or number, "doc_date": doc_date,
                                                  "due_date": inv.get("due_date"), "amount": Decimal(amount) / 100, "receipt_ids": [rid],
                                                  "notes": "Bon non payé (à crédit)" if credit else None,
                                                  "force": d.get("force"), "duplicate_reason": d.get("duplicate_reason")})["id"]
    return out


def receipt_mark_unpaid(c, u, d):
    """v1.12.0 : un bon déjà saisi, sans facture, devient « non payé » : son montant devient une dette chez le fournisseur."""
    need(u, "magasinier")
    rid = intid(d, "receipt_id")
    r = one(c, "SELECT * FROM receipts WHERE id=?", (rid,))
    if not r or r["status"] != "validee": raise Err("Bon introuvable ou annulé", 404)
    if r["paye_par"] == "direction": raise Err("Ce bon a été payé par la direction : il ne peut pas devenir une dette")
    if r["paye_par"] == "jolie_vue": raise Err("Ce bon a été payé avec l'argent Jolie Vue : il ne peut pas devenir une dette")
    if val(c, "SELECT COUNT(*) FROM invoice_receipts ir JOIN invoices i ON i.id=ir.invoice_id WHERE ir.receipt_id=? AND i.status='active'", (rid,)):
        raise Err("Ce bon a déjà une facture ou une dette", 409)
    out = create_invoice(c, u, {"client_uid": uid(d), "supplier_id": r["supplier_id"], "number": r["number"], "doc_date": r["doc_date"],
                                "amount": Decimal(r["total"]) / 100, "receipt_ids": [rid], "notes": "Bon non payé (à crédit)"})
    c.execute("UPDATE receipts SET paye_par='credit' WHERE id=?", (rid,))
    audit(c, u["id"], "bon_non_paye", "receipt", rid, {"invoice": out.get("id"), "total": r["total"]})
    return out


def cancel_receipt(c, u, d):
    """Magasinier ou direction. Seul blocage : la facture du bon a déjà été payée (même en partie) par la direction."""
    rid = intid(d, "receipt_id"); reason = text(d, "reason", 300, False, "Motif") or ("Annulé par " + u["display_name"])
    r = one(c, "SELECT * FROM receipts WHERE id=?", (rid,))
    if not r or r["status"] != "validee": raise Err("Bon introuvable ou déjà annulé", 409)
    for inv in rows(c, "SELECT i.id FROM invoice_receipts ir JOIN invoices i ON i.id=ir.invoice_id WHERE ir.receipt_id=? AND i.status='active'", (rid,)):
        if paid(c, inv["id"]): raise Err("Impossible : la facture de ce bon a déjà été payée par la direction", 409, "deja_payee")
        others = val(c, "SELECT COUNT(*) FROM invoice_receipts WHERE invoice_id=? AND receipt_id<>?", (inv["id"], rid))
        if not others: cancel_invoice(c, u, {"invoice_id": inv["id"], "reason": "Bon annulé : " + reason})
    for l in rows(c, "SELECT * FROM receipt_lines WHERE receipt_id=?", (rid,)):
        move(c, u, l["item_id"], "annulation_reception", -l["qty"], -l["total"], None, "reception", rid, allow_clamp=True)
    c.execute("DELETE FROM invoice_receipts WHERE receipt_id=?", (rid,))
    c.execute("UPDATE receipts SET status='annulee',cancelled_by=?,cancelled_at=?,cancel_reason=? WHERE id=?", (u["id"], now(), reason, rid))
    audit(c, u["id"], "reception_annulee", "receipt", rid, {"reason": reason})
    return {"ok": True}


# ---------------------------------------------------------------- sorties, retours, pertes
def create_issue(c, u, d):
    need(u, "magasinier")
    ex = existing(c, "issue_slips", uid(d))
    if ex: return ex
    kind = d.get("kind") or "sortie"
    if kind not in ISSUE_KINDS: raise Err("Type de mouvement inconnu")
    service = d.get("service") or None
    supplier = None
    if kind in ("sortie", "retour_service"):
        if service not in SERVICES: raise Err("Choisissez le service")
    else: service = None
    reason = text(d, "reason", 300, False, "Motif")
    if kind == "retour_fournisseur":
        supplier = intid(d, "supplier_id", "Fournisseur")
        if not one(c, "SELECT id FROM suppliers WHERE id=?", (supplier,)): raise Err("Fournisseur inconnu")
    lines = d.get("lines")
    if not isinstance(lines, list) or not lines: raise Err("Ajoutez au moins un article")
    if len(lines) > 200: raise Err("200 lignes maximum")
    parsed, seen = [], {}
    for i, x in enumerate(lines, 1):
        it = get_item(c, intid(x, "item_id", f"Article ligne {i}"), active_only=False)
        _, _, _, milli = to_base(c, it, x.get("qty"), x.get("unit"))
        seen[it["id"]] = seen.get(it["id"], 0) + milli
        parsed.append((it, milli))
    if kind != "retour_service":
        short = []
        for iid, q in seen.items():
            it = one(c, "SELECT name,qty,base_unit FROM items WHERE id=?", (iid,))
            if it["qty"] < q: short.append(f"{it['name']} (disponible {fmt_qty(it['qty'], it['base_unit'])}, demandé {fmt_qty(q, it['base_unit'])})")
        if short: raise Err("Stock insuffisant : " + " ; ".join(short), 409, "stock_insuffisant")
    c.execute("INSERT INTO issue_slips(kind,service,supplier_id,requested_by,reason,created_by,created_at,client_uid) VALUES(?,?,?,?,?,?,?,?)",
              (kind, service, supplier, text(d, "requested_by", 60, False), reason, u["id"], now(), uid(d)))
    sid = val(c, "SELECT last_insert_rowid()")
    total = 0
    for it, milli in parsed:
        total += abs(move(c, u, it["id"], kind, milli if kind == "retour_service" else -milli, None, service, "issue", sid))
    c.execute("UPDATE issue_slips SET total=? WHERE id=?", (total, sid))
    audit(c, u["id"], kind, "issue", sid, {"service": service, "lignes": len(parsed), "valeur": total})
    return {"id": sid, "total": total}


# ---------------------------------------------------------------- factures
def due(c, invoice_id):
    inv = one(c, "SELECT amount,status FROM invoices WHERE id=?", (invoice_id,))
    if not inv: raise Err("Facture inconnue", 404)
    if inv["status"] != "active": return 0
    cr = val(c, "SELECT COALESCE(SUM(amount),0) FROM credit_notes WHERE invoice_id=?", (invoice_id,))
    return inv["amount"] - cr - paid(c, invoice_id)


def paid(c, invoice_id, request_id=None):
    sql = "SELECT COALESCE(SUM(p.amount),0) FROM payments p LEFT JOIN payment_cancellations x ON x.payment_id=p.id WHERE x.payment_id IS NULL AND p.invoice_id=?"
    args = [invoice_id]
    if request_id: sql += " AND p.request_id=?"; args.append(request_id)
    return val(c, sql, args)


def link_receipts(c, inv_id, supplier, ids):
    for r in ids:
        rec = one(c, "SELECT * FROM receipts WHERE id=?", (r,))
        if not rec or rec["status"] != "validee" or rec["supplier_id"] != supplier: raise Err(f"Bon {r} : introuvable, annulé ou d'un autre fournisseur")
        if val(c, "SELECT paye_par FROM receipts WHERE id=?", (r,)) == "direction": raise Err("Ce bon a été payé par la direction : il ne se rattache à aucune facture")
        if rec["paye_par"] == "jolie_vue": raise Err("Ce bon a été payé avec l'argent Jolie Vue : il ne se rattache à aucune facture")
        other = one(c, "SELECT i.number FROM invoice_receipts ir JOIN invoices i ON i.id=ir.invoice_id WHERE ir.receipt_id=? AND ir.invoice_id<>? AND i.status='active'", (r, inv_id))
        if other: raise Err(f"Le bon {rec['number']} est déjà rapproché de la facture {other['number']}", 409)
        c.execute("DELETE FROM invoice_receipts WHERE receipt_id=?", (r,))
        c.execute("INSERT INTO invoice_receipts(invoice_id,receipt_id) VALUES(?,?)", (inv_id, r))


def create_invoice(c, u, d):
    ex = existing(c, "invoices", uid(d))
    if ex: return ex
    kind = d.get("kind") or "facture"
    if kind not in ("facture", "solde_initial"): raise Err("Type de pièce inconnu")
    sup = intid(d, "supplier_id", "Fournisseur")
    if not one(c, "SELECT id FROM suppliers WHERE id=?", (sup,)): raise Err("Fournisseur inconnu")
    number = text(d, "number", 60, label="N° de facture") if kind == "facture" else (text(d, "number", 60, False) or "SOLDE-INITIAL")
    key = number_key(number) if kind == "facture" else "SOLDEINITIAL" + number_key(number)
    doc_date = day(d, "doc_date", "Date de facture")
    if doc_date > date.today().isoformat(): raise Err("La date de facture ne peut pas être dans le futur")
    due_date = day(d, "due_date", "Échéance", required=False)
    amount = money(d.get("amount"), "Montant TTC")
    dup = duplicate_check(c, "invoices", sup, key, amount, doc_date, d, "numéro de facture")
    c.execute("INSERT INTO invoices(supplier_id,kind,number,number_key,doc_date,due_date,amount,notes,status,duplicate_reason,created_by,created_at,client_uid) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
              (sup, kind, number, key, doc_date, due_date, amount, text(d, "notes", 500, False), "active", dup, u["id"], now(), uid(d)))
    iid = val(c, "SELECT last_insert_rowid()")
    ids = d.get("receipt_ids") or []
    if not isinstance(ids, list): raise Err("Bons rapprochés invalides")
    link_receipts(c, iid, sup, [intid({"x": r}, "x") for r in ids])
    audit(c, u["id"], "facture_enregistree", "invoice", iid, {"number": number, "amount": amount, "kind": kind, "bons": ids, "doublon_force": dup})
    return {"id": iid, "ecart": reconcile(c, iid)["ecart"]}


def reconcile(c, iid):
    inv = one(c, "SELECT * FROM invoices WHERE id=?", (iid,))
    rec = rows(c, "SELECT r.id,r.number,r.doc_date,r.total FROM invoice_receipts ir JOIN receipts r ON r.id=ir.receipt_id WHERE ir.invoice_id=? ORDER BY r.doc_date", (iid,))
    t = sum(r["total"] for r in rec)
    return {"bons": rec, "total_bons": t, "ecart": (inv["amount"] - t) if rec else None}


def invoice_link(c, u, d):
    iid = intid(d, "invoice_id")
    inv = one(c, "SELECT * FROM invoices WHERE id=?", (iid,))
    if not inv or inv["status"] != "active": raise Err("Facture introuvable", 404)
    ids = [intid({"x": r}, "x") for r in (d.get("receipt_ids") or [])]
    c.execute("DELETE FROM invoice_receipts WHERE invoice_id=?", (iid,))
    link_receipts(c, iid, inv["supplier_id"], ids)
    audit(c, u["id"], "rapprochement", "invoice", iid, {"bons": ids})
    return reconcile(c, iid)


def invoice_add_stock(c, u, d):
    """v1.11.0 : facture saisie sans ses produits -> on saisit les produits, ils entrent dans le stock
    via un bon de réception créé automatiquement et rapproché de la facture (la dette n'est pas doublée)."""
    need(u, "magasinier")
    iid = intid(d, "invoice_id")
    inv = one(c, "SELECT * FROM invoices WHERE id=?", (iid,))
    if not inv or inv["status"] != "active" or inv["kind"] != "facture": raise Err("Facture introuvable ou annulée", 404)
    r = create_receipt(c, u, {"client_uid": d.get("client_uid"), "supplier_id": inv["supplier_id"], "number": "Facture " + inv["number"],
                              "doc_date": inv["doc_date"], "lines": d.get("lines"), "notes": "Produits de la facture " + inv["number"]})
    if not r.get("deja_enregistre"):
        link_receipts(c, iid, inv["supplier_id"], [r["id"]])
        audit(c, u["id"], "facture_produits_ajoutes", "invoice", iid, {"bon": r["id"], "total": r.get("total")})
    return {"id": r["id"], "total": r.get("total"), "ecart": reconcile(c, iid)["ecart"]}


def cancel_invoice(c, u, d):
    """Magasinier ou direction. Seul blocage : la direction a déjà payé cette facture (même en partie)."""
    iid = intid(d, "invoice_id"); reason = text(d, "reason", 300, False, "Motif") or ("Annulée par " + u["display_name"])
    inv = one(c, "SELECT * FROM invoices WHERE id=?", (iid,))
    if not inv or inv["status"] != "active": raise Err("Facture introuvable ou déjà annulée", 409)
    if paid(c, iid): raise Err("Impossible : cette facture a déjà été payée par la direction", 409, "deja_payee")
    if any(handed(c, x["id"]) for x in rows(c, f"SELECT r.id FROM payment_request_lines l JOIN payment_requests r ON r.id=l.request_id WHERE l.invoice_id=? AND r.status IN {OPEN_REQUEST + ('payee',)}", (iid,))):
        raise Err("Impossible : la direction a déjà remis l'argent pour payer cette facture", 409, "deja_payee")
    for l in rows(c, f"SELECT l.id,l.request_id FROM payment_request_lines l JOIN payment_requests r ON r.id=l.request_id WHERE l.invoice_id=? AND r.status IN {OPEN_REQUEST}", (iid,)):
        c.execute("DELETE FROM payment_request_lines WHERE id=?", (l["id"],))
        if not val(c, "SELECT COUNT(*) FROM payment_request_lines WHERE request_id=?", (l["request_id"],)):
            c.execute("UPDATE payment_requests SET status='cloturee',closed_at=?,review_comment=COALESCE(review_comment,'')||? WHERE id=?",
                      (now(), " Annulée : plus aucune facture.", l["request_id"]))
        else: request_status_refresh(c, l["request_id"])
    c.execute("UPDATE invoices SET status='annulee',cancelled_by=?,cancelled_at=?,cancel_reason=? WHERE id=?", (u["id"], now(), reason, iid))
    c.execute("DELETE FROM invoice_receipts WHERE invoice_id=?", (iid,))
    audit(c, u["id"], "facture_annulee", "invoice", iid, {"reason": reason})
    return {"ok": True}


def create_credit(c, u, d):
    ex = existing(c, "credit_notes", uid(d))
    if ex: return ex
    iid = intid(d, "invoice_id", "Facture")
    amount = money(d.get("amount"), "Montant de l'avoir")
    if amount > due(c, iid): raise Err(f"L'avoir dépasse le reste dû ({fmt_da(due(c, iid))})", 409)
    c.execute("INSERT INTO credit_notes(invoice_id,number,amount,doc_date,reason,created_by,created_at,client_uid) VALUES(?,?,?,?,?,?,?,?)",
              (iid, text(d, "number", 60, label="N° d'avoir"), amount, day(d, "doc_date", "Date"), text(d, "reason", 300, label="Motif"), u["id"], now(), uid(d)))
    cid = val(c, "SELECT last_insert_rowid()")
    audit(c, u["id"], "avoir_enregistre", "credit", cid, {"invoice": iid, "amount": amount})
    refresh_requests_for_invoice(c, iid)
    return {"id": cid}


# ---------------------------------------------------------------- demandes de paiement
def week_bounds(c, any_day):
    ws = int(D.setting(c, "week_start"))  # 0=dimanche
    d0 = date.fromisoformat(any_day)
    back = (d0.isoweekday() % 7 - ws) % 7
    start = d0 - timedelta(days=back)
    return start.isoformat(), (start + timedelta(days=6)).isoformat()


def locked_invoices(c, exclude_request=None):
    return {r["invoice_id"]: r["number"] for r in rows(c, f"SELECT l.invoice_id,r.number FROM payment_request_lines l JOIN payment_requests r ON r.id=l.request_id WHERE r.status IN {OPEN_REQUEST} AND r.id<>?", (exclude_request or 0,))}


def invoices_payable(c, exclude_request=None):
    locked = locked_invoices(c, exclude_request)
    out = []
    for inv in rows(c, "SELECT i.*,s.name supplier FROM invoices i JOIN suppliers s ON s.id=i.supplier_id WHERE i.status='active' ORDER BY s.name,i.doc_date"):
        dv = due(c, inv["id"])
        if dv > 0:
            inv["due"] = dv; inv["locked_by"] = locked.get(inv["id"]); out.append(inv)
    return out


def request_lines_input(c, d, rid=None, week_start=None):
    lines = d.get("lines")
    if not isinstance(lines, list) or not lines: raise Err("Sélectionnez au moins une facture")
    locked = locked_invoices(c, rid)
    out, seen = [], set()
    for x in lines:
        iid = intid(x, "invoice_id", "Facture")
        if iid in seen: raise Err("Facture en double dans la demande")
        seen.add(iid)
        inv = one(c, "SELECT i.*,s.name supplier FROM invoices i JOIN suppliers s ON s.id=i.supplier_id WHERE i.id=?", (iid,))
        if not inv or inv["status"] != "active": raise Err("Facture introuvable ou annulée")
        if iid in locked: raise Err(f"La facture {inv['number']} ({inv['supplier']}) est déjà dans la demande {locked[iid]}", 409, "deja_demandee")
        dv = due(c, iid)
        if dv <= 0: raise Err(f"La facture {inv['number']} est déjà réglée", 409)
        amt = dv if x.get("amount") in (None, "") else money(x.get("amount"), f"Montant facture {inv['number']}")
        if amt > dv: raise Err(f"Facture {inv['number']} : montant demandé supérieur au reste dû ({fmt_da(dv)})", 409)
        out.append((iid, dv, amt, 1 if week_start and inv["doc_date"] < week_start else 0))
    return out


def next_request_number(c, year):
    n = val(c, "SELECT COUNT(*) FROM payment_requests WHERE number LIKE ?", (f"DP-{year}-%",)) + 1
    return f"DP-{year}-{n:03d}"


def snapshot(c, rid):
    r = one(c, "SELECT * FROM payment_requests WHERE id=?", (rid,))
    r["lines"] = rows(c, "SELECT * FROM payment_request_lines WHERE request_id=? ORDER BY id", (rid,))
    return json.dumps(r, ensure_ascii=False)


def save_request(c, u, d):
    need(u, "magasinier")
    rid = intid(d, "id", required=False)
    if rid:
        r = one(c, "SELECT * FROM payment_requests WHERE id=?", (rid,))
        if not r: raise Err("Demande inconnue", 404)
        if r["status"] not in ("brouillon", "a_corriger", "soumise", "approuvee", "refusee") or request_paid(c, rid) or handed(c, rid):
            raise Err("La direction a déjà sorti de l'argent pour cette demande : elle n'est plus modifiable", 409, "deja_payee")
        lines = request_lines_input(c, d, rid, r["week_start"])
        c.execute("DELETE FROM payment_request_lines WHERE request_id=?", (rid,))
        c.execute("UPDATE payment_requests SET note=? WHERE id=?", (text(d, "note", 1000, False), rid))
        if r["status"] in ("soumise", "approuvee", "refusee"):  # modifiée après envoi : la direction devra la revoir
            c.execute("UPDATE payment_requests SET status='a_corriger',reviewed_by=NULL,reviewed_at=NULL WHERE id=?", (rid,))
    else:
        ex = existing(c, "payment_requests", uid(d))
        if ex: return ex
        ws, we = week_bounds(c, day(d, "week_of", "Semaine", default=date.today().isoformat()))
        lines = request_lines_input(c, d, None, ws)
        c.execute("INSERT INTO payment_requests(number,week_start,week_end,status,note,created_by,created_at,client_uid) VALUES(?,?,?,?,?,?,?,?)",
                  (next_request_number(c, ws[:4]), ws, we, "brouillon", text(d, "note", 1000, False), u["id"], now(), uid(d)))
        rid = val(c, "SELECT last_insert_rowid()")
    for iid, dv, amt, old in lines:
        c.execute("INSERT INTO payment_request_lines(request_id,invoice_id,due_at_submit,requested,is_old) VALUES(?,?,?,?,?)", (rid, iid, dv, amt, old))
    audit(c, u["id"], "demande_enregistree", "request", rid, {"lignes": len(lines), "total": sum(x[2] for x in lines)})
    if d.get("submit"): return submit_request(c, u, {"request_id": rid})
    return {"id": rid}


def submit_request(c, u, d):
    need(u, "magasinier")
    rid = intid(d, "request_id")
    r = one(c, "SELECT * FROM payment_requests WHERE id=?", (rid,))
    if not r or r["status"] not in ("brouillon", "a_corriger", "soumise", "approuvee", "refusee") or request_paid(c, rid) or handed(c, rid):
        raise Err("Cette demande ne peut plus être soumise (déjà payée ou clôturée)", 409)
    for l in rows(c, "SELECT * FROM payment_request_lines WHERE request_id=?", (rid,)):
        dv = due(c, l["invoice_id"])
        if l["requested"] > dv: raise Err("Une facture a été réglée ou modifiée entre-temps : ouvrez la demande et corrigez-la", 409)
        c.execute("UPDATE payment_request_lines SET due_at_submit=?,approved=NULL WHERE id=?", (dv, l["id"]))
    c.execute("UPDATE payment_requests SET status='soumise',revision=revision+1,submitted_at=?,reviewed_by=NULL,reviewed_at=NULL WHERE id=?", (now(), rid))
    rev = val(c, "SELECT revision FROM payment_requests WHERE id=?", (rid,))
    c.execute("INSERT INTO payment_request_revisions(request_id,revision,event,snapshot,user_id,at) VALUES(?,?,?,?,?,?)", (rid, rev, "soumise", snapshot(c, rid), u["id"], now()))
    audit(c, u["id"], "demande_soumise", "request", rid, {"revision": rev})
    return {"id": rid, "revision": rev}


def request_paid(c, rid):
    return val(c, "SELECT COUNT(*) FROM payments p LEFT JOIN payment_cancellations x ON x.payment_id=p.id WHERE x.payment_id IS NULL AND p.request_id=?", (rid,))


def handed(c, rid):
    """Argent remis au magasinier pour cette demande (remises non annulées)."""
    return val(c, "SELECT COALESCE(SUM(h.amount),0) FROM cash_handouts h LEFT JOIN cash_handout_cancellations x ON x.handout_id=h.id WHERE x.handout_id IS NULL AND h.request_id=?", (rid,))


def give_cash(c, u, d):
    """v1.14.0 : la direction note l'argent (espèces) donné au magasinier pour payer une demande approuvée.
    Ce n'est pas un paiement : la dette ne baisse que lorsque le paiement de chaque facture est confirmé."""
    need(u, "direction")
    ex = existing(c, "cash_handouts", uid(d))
    if ex: return ex
    rid = intid(d, "request_id", "Demande")
    r = one(c, "SELECT * FROM payment_requests WHERE id=?", (rid,))
    if not r: raise Err("Demande inconnue", 404)
    if r["status"] not in ("approuvee", "partiellement_payee", "payee"): raise Err("Approuvez d'abord la demande avant de remettre l'argent", 409, "non_approuvee")
    amount = money(d.get("amount"), "Montant remis")
    given_on = day(d, "given_on", "Date de la remise", default=date.today().isoformat())
    if given_on > date.today().isoformat(): raise Err("La date de la remise ne peut pas être dans le futur")
    c.execute("INSERT INTO cash_handouts(request_id,amount,given_on,note,created_by,created_at,client_uid) VALUES(?,?,?,?,?,?,?)",
              (rid, amount, given_on, text(d, "note", 300, False), u["id"], now(), uid(d)))
    hid = val(c, "SELECT last_insert_rowid()")
    audit(c, u["id"], "argent_remis", "handout", hid, {"request": r["number"], "amount": amount, "given_on": given_on})
    return {"id": hid, "total": handed(c, rid)}


def cancel_cash(c, u, d):
    need(u, "direction")
    hid = intid(d, "handout_id"); reason = text(d, "reason", 300, False, "Motif")
    h = one(c, "SELECT * FROM cash_handouts WHERE id=?", (hid,))
    if not h: raise Err("Remise inconnue", 404)
    if one(c, "SELECT 1 FROM cash_handout_cancellations WHERE handout_id=?", (hid,)): raise Err("Remise déjà annulée", 409)
    c.execute("INSERT INTO cash_handout_cancellations(handout_id,reason,user_id,at) VALUES(?,?,?,?)", (hid, reason, u["id"], now()))
    audit(c, u["id"], "argent_remis_annule", "handout", hid, {"reason": reason, "amount": h["amount"]})
    return {"ok": True}


CASH_BOXES = ("roulement", "jolie_vue")


def cash_boxes(c):
    """v1.15.0 : ce que le magasinier doit avoir en main, par caisse (remis - dépensé - rendu)."""
    out = {b: {"remis": 0, "depense": 0, "rendu": 0} for b in CASH_BOXES}
    for r in rows(c, "SELECT m.box,m.kind,SUM(m.amount) t FROM cash_box_moves m LEFT JOIN cash_box_cancellations x ON x.move_id=m.id WHERE x.move_id IS NULL GROUP BY m.box,m.kind"):
        out[r["box"]][r["kind"]] = r["t"]
    out["jolie_vue"]["bons"] = val(c, "SELECT COALESCE(SUM(total),0) FROM receipts WHERE status='validee' AND paye_par='jolie_vue'")
    out["jolie_vue"]["depense"] += out["jolie_vue"]["bons"]  # les réceptions « argent Jolie Vue » se déduisent seules
    for b in out.values(): b["reste"] = b["remis"] - b["depense"] - b["rendu"]
    return out


def cash_box_detail(c, box):
    if box not in CASH_BOXES: raise Err("Caisse inconnue", 404)
    bons = rows(c, """SELECT r.id,r.number,r.doc_date,r.total,s.name supplier FROM receipts r JOIN suppliers s ON s.id=r.supplier_id
                      WHERE r.status='validee' AND r.paye_par='jolie_vue' ORDER BY r.doc_date DESC,r.id DESC LIMIT 200""") if box == "jolie_vue" else []
    return dict(cash_boxes(c)[box], box=box, receptions=bons, moves=rows(c, """SELECT m.*,u.display_name by_name,x.at cancelled_at FROM cash_box_moves m JOIN users u ON u.id=m.created_by
                                                             LEFT JOIN cash_box_cancellations x ON x.move_id=m.id WHERE m.box=? ORDER BY m.on_date DESC,m.id DESC LIMIT 200""", (box,)))


def cash_box_add(c, u, d):
    """Argent remis ou rendu : direction seulement. Dépense : direction ou magasinier. Aucun effet sur le stock ni les dettes."""
    box, kind = d.get("box"), d.get("kind")
    if box not in CASH_BOXES: raise Err("Choisissez la caisse")
    if kind not in ("remis", "depense", "rendu"): raise Err("Type de mouvement inconnu")
    if kind != "depense": need(u, "direction")
    ex = existing(c, "cash_box_moves", uid(d))
    if ex: return ex
    amount = money(d.get("amount"), "Montant")
    on = day(d, "on_date", "Date", default=date.today().isoformat())
    if on > date.today().isoformat(): raise Err("La date ne peut pas être dans le futur")
    note = text(d, "note", 300, kind == "depense", "Motif de la dépense")
    c.execute("INSERT INTO cash_box_moves(box,kind,amount,on_date,note,created_by,created_at,client_uid) VALUES(?,?,?,?,?,?,?,?)", (box, kind, amount, on, note or "", u["id"], now(), uid(d)))
    mid = val(c, "SELECT last_insert_rowid()")
    audit(c, u["id"], "caisse_magasinier_" + kind, "cash_box", mid, {"caisse": box, "amount": amount, "date": on, "note": note})
    return {"id": mid, "reste": cash_boxes(c)[box]["reste"]}


def cash_box_cancel(c, u, d):
    mid = intid(d, "move_id")
    m = one(c, "SELECT * FROM cash_box_moves WHERE id=?", (mid,))
    if not m: raise Err("Mouvement inconnu", 404)
    if u["role"] != "direction" and (m["kind"] != "depense" or m["created_by"] != u["id"]): need(u, "direction")
    if one(c, "SELECT 1 FROM cash_box_cancellations WHERE move_id=?", (mid,)): raise Err("Mouvement déjà annulé", 409)
    c.execute("INSERT INTO cash_box_cancellations(move_id,user_id,at) VALUES(?,?,?)", (mid, u["id"], now()))
    audit(c, u["id"], "caisse_magasinier_annule", "cash_box", mid, {"caisse": m["box"], "type": m["kind"], "amount": m["amount"]})
    return {"ok": True}


def delete_draft(c, u, d):
    """Annuler une demande (magasinier) : possible à toute étape tant que la direction n'a rien payé."""
    need(u, "magasinier")
    rid = intid(d, "request_id")
    r = one(c, "SELECT * FROM payment_requests WHERE id=?", (rid,))
    if not r or r["status"] in ("payee", "cloturee"): raise Err("Demande introuvable ou déjà clôturée", 409)
    if request_paid(c, rid): raise Err("Impossible : la direction a déjà payé une partie de cette demande", 409, "deja_payee")
    if handed(c, rid): raise Err("Impossible : la direction a déjà remis l'argent de cette demande", 409, "deja_payee")
    c.execute("DELETE FROM payment_request_lines WHERE request_id=?", (rid,))
    c.execute("UPDATE payment_requests SET status='cloturee',closed_at=?,review_comment=COALESCE(review_comment,'')||' Annulée par le magasinier.' WHERE id=?", (now(), rid))
    audit(c, u["id"], "brouillon_abandonne", "request", rid)
    return {"ok": True}


def review_request(c, u, d):
    need(u, "direction")
    rid = intid(d, "request_id"); action = d.get("action")
    r = one(c, "SELECT * FROM payment_requests WHERE id=?", (rid,))
    if not r or r["status"] != "soumise": raise Err("Cette demande n'est pas en attente de validation", 409)
    if action not in ("approuver", "refuser", "corriger"): raise Err("Action inconnue")
    comment = text(d, "comment", 1000, action != "approuver", "Commentaire")
    status = {"approuver": "approuvee", "refuser": "refusee", "corriger": "a_corriger"}[action]
    if action == "approuver":
        caps = {int(k): v for k, v in (d.get("approved") or {}).items()} if isinstance(d.get("approved"), dict) else {}
        for l in rows(c, "SELECT * FROM payment_request_lines WHERE request_id=?", (rid,)):
            a = l["requested"] if l["id"] not in caps else money(caps[l["id"]], "Montant approuvé", allow_zero=True)
            if a > l["requested"]: raise Err("Le montant approuvé ne peut pas dépasser le montant demandé")
            c.execute("UPDATE payment_request_lines SET approved=? WHERE id=?", (a, l["id"]))
        if not val(c, "SELECT COALESCE(SUM(approved),0) FROM payment_request_lines WHERE request_id=?", (rid,)):
            raise Err("Montant approuvé nul : refusez plutôt la demande")
    c.execute("UPDATE payment_requests SET status=?,reviewed_by=?,reviewed_at=?,review_comment=? WHERE id=?", (status, u["id"], now(), comment, rid))
    c.execute("INSERT INTO payment_request_revisions(request_id,revision,event,snapshot,user_id,at) VALUES(?,?,?,?,?,?)", (rid, r["revision"], status, snapshot(c, rid), u["id"], now()))
    audit(c, u["id"], "demande_" + status, "request", rid, {"comment": comment})
    return {"ok": True, "statut": status}


def request_status_refresh(c, rid):
    r = one(c, "SELECT * FROM payment_requests WHERE id=?", (rid,))
    if r["status"] not in ("approuvee", "partiellement_payee", "payee"): return
    total_app = paid_sum = 0; complete = True
    for l in rows(c, "SELECT * FROM payment_request_lines WHERE request_id=?", (rid,)):
        p = paid(c, l["invoice_id"], rid)
        total_app += l["approved"] or 0; paid_sum += p
        if p < (l["approved"] or 0) and due(c, l["invoice_id"]) > 0: complete = False
    st = "payee" if complete and paid_sum > 0 else ("partiellement_payee" if paid_sum > 0 else ("payee" if complete else "approuvee"))
    if st != r["status"]:
        c.execute("UPDATE payment_requests SET status=?,closed_at=? WHERE id=?", (st, now() if st == "payee" else None, rid))


def refresh_requests_for_invoice(c, iid):
    for r in rows(c, "SELECT DISTINCT request_id FROM payment_request_lines WHERE invoice_id=?", (iid,)):
        request_status_refresh(c, r["request_id"])


def confirm_payment(c, u, d):
    need(u, "direction")
    ex = existing(c, "payments", uid(d))
    if ex: return ex
    rid = intid(d, "request_id", "Demande"); iid = intid(d, "invoice_id", "Facture")
    r = one(c, "SELECT * FROM payment_requests WHERE id=?", (rid,))
    if not r: raise Err("Demande inconnue", 404)
    if r["status"] not in ("approuvee", "partiellement_payee"):
        raise Err("Paiement impossible : la demande doit être approuvée (statut actuel : " + r["status"].replace("_", " ") + ")", 409, "non_approuvee")
    l = one(c, "SELECT * FROM payment_request_lines WHERE request_id=? AND invoice_id=?", (rid, iid))
    if not l: raise Err("Cette facture ne fait pas partie de la demande", 409)
    amount = money(d.get("amount"), "Montant payé")
    remaining = min((l["approved"] or 0) - paid(c, iid, rid), due(c, iid))
    if remaining <= 0: raise Err("Cette facture est déjà entièrement réglée pour cette demande : double paiement refusé", 409, "double_paiement")
    if amount > remaining: raise Err(f"Montant supérieur au reste à payer ({fmt_da(remaining)})", 409, "depassement")
    mode = d.get("mode")
    if mode not in PAY_MODES: raise Err("Mode de paiement : espèces, chèque, virement ou autre")
    paid_on = day(d, "paid_on", "Date du paiement", default=date.today().isoformat())
    if paid_on > date.today().isoformat(): raise Err("La date de paiement ne peut pas être dans le futur")
    ref = text(d, "reference", 80, mode in ("cheque", "virement"), "Référence (n° de chèque ou de virement)")
    c.execute("INSERT INTO payments(invoice_id,request_id,amount,paid_on,mode,reference,note,confirmed_by,confirmed_at,client_uid) VALUES(?,?,?,?,?,?,?,?,?,?)",
              (iid, rid, amount, paid_on, mode, ref, text(d, "note", 300, False), u["id"], now(), uid(d)))
    pid = val(c, "SELECT last_insert_rowid()")
    request_status_refresh(c, rid)
    audit(c, u["id"], "paiement_confirme", "payment", pid, {"request": r["number"], "invoice": iid, "amount": amount, "mode": mode, "reference": ref})
    return {"id": pid, "reste": remaining - amount}


def cancel_payment(c, u, d):
    need(u, "direction")
    pid = intid(d, "payment_id"); reason = text(d, "reason", 300, label="Motif")
    p = one(c, "SELECT * FROM payments WHERE id=?", (pid,))
    if not p: raise Err("Paiement inconnu", 404)
    if one(c, "SELECT 1 FROM payment_cancellations WHERE payment_id=?", (pid,)): raise Err("Paiement déjà annulé", 409)
    c.execute("INSERT INTO payment_cancellations(payment_id,reason,user_id,at) VALUES(?,?,?,?)", (pid, reason, u["id"], now()))
    st = val(c, "SELECT status FROM payment_requests WHERE id=?", (p["request_id"],))
    if st == "payee":
        c.execute("UPDATE payment_requests SET status='partiellement_payee',closed_at=NULL WHERE id=?", (p["request_id"],))
    request_status_refresh(c, p["request_id"])
    audit(c, u["id"], "paiement_annule", "payment", pid, {"reason": reason, "amount": p["amount"]})
    return {"ok": True}


def close_request(c, u, d):
    need(u, "direction")
    rid = intid(d, "request_id")
    r = one(c, "SELECT * FROM payment_requests WHERE id=?", (rid,))
    if not r or r["status"] not in ("approuvee", "partiellement_payee"): raise Err("Seule une demande approuvée ou partiellement payée peut être clôturée", 409)
    c.execute("UPDATE payment_requests SET status='cloturee',closed_at=?,review_comment=COALESCE(review_comment,'')||? WHERE id=?",
              (now(), " | Clôturée : " + text(d, "comment", 300, False), rid))
    audit(c, u["id"], "demande_cloturee", "request", rid)
    return {"ok": True}


def request_detail(c, rid):
    r = one(c, "SELECT r.*,u.display_name author,v.display_name reviewer FROM payment_requests r JOIN users u ON u.id=r.created_by LEFT JOIN users v ON v.id=r.reviewed_by WHERE r.id=?", (rid,))
    if not r: raise Err("Demande inconnue", 404)
    r["lines"] = rows(c, """SELECT l.*,i.number,i.doc_date,i.due_date,i.amount invoice_amount,i.kind,s.name supplier,s.id supplier_id
                           FROM payment_request_lines l JOIN invoices i ON i.id=l.invoice_id JOIN suppliers s ON s.id=i.supplier_id
                           WHERE l.request_id=? ORDER BY s.name,i.doc_date""", (rid,))
    for l in r["lines"]:
        l["paid"] = paid(c, l["invoice_id"], rid); l["due_now"] = due(c, l["invoice_id"])
        l["reste_a_payer"] = max(0, min((l["approved"] if l["approved"] is not None else l["requested"]) - l["paid"], l["due_now"]))
    r["payments"] = rows(c, """SELECT p.*,i.number invoice_number,s.name supplier,u.display_name by_name,x.reason cancel_reason,x.at cancelled_at
                              FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN suppliers s ON s.id=i.supplier_id JOIN users u ON u.id=p.confirmed_by
                              LEFT JOIN payment_cancellations x ON x.payment_id=p.id WHERE p.request_id=? ORDER BY p.id""", (rid,))
    r["handouts"] = rows(c, """SELECT h.*,u.display_name by_name,x.at cancelled_at,x.reason cancel_reason FROM cash_handouts h JOIN users u ON u.id=h.created_by
                              LEFT JOIN cash_handout_cancellations x ON x.handout_id=h.id WHERE h.request_id=? ORDER BY h.id""", (rid,))
    r["total_handed"] = handed(c, rid)
    r["total_paid_cash"] = sum(p["amount"] for p in r["payments"] if p["mode"] == "especes" and not p["cancelled_at"])
    r["cash_left"] = r["total_handed"] - r["total_paid_cash"]
    r["history"] = rows(c, "SELECT h.revision,h.event,h.at,u.display_name who FROM payment_request_revisions h JOIN users u ON u.id=h.user_id WHERE request_id=? ORDER BY h.id", (rid,))
    r["total_requested"] = sum(l["requested"] for l in r["lines"])
    r["total_approved"] = sum(l["approved"] or 0 for l in r["lines"]) if r["status"] not in ("brouillon", "soumise", "a_corriger", "refusee") else None
    r["total_paid"] = sum(l["paid"] for l in r["lines"])
    r["total_old"] = sum(l["requested"] for l in r["lines"] if l["is_old"])
    return r


# ---------------------------------------------------------------- inventaires
def save_inventory(c, u, d):
    iid = intid(d, "id", required=False)
    if iid:
        inv = one(c, "SELECT * FROM inventories WHERE id=?", (iid,))
        if not inv or inv["status"] != "brouillon": raise Err("Inventaire non modifiable", 409)
        if inv["created_by"] != u["id"] and u["role"] != "direction": raise Err("Inventaire d'un autre utilisateur", 403)
    else:
        c.execute("INSERT INTO inventories(status,note,created_by,created_at) VALUES('brouillon',?,?,?)", (text(d, "note", 300, False), u["id"], now()))
        iid = val(c, "SELECT last_insert_rowid()")
    for x in d.get("lines") or []:
        it = get_item(c, intid(x, "item_id", "Article"), active_only=False)
        if x.get("counted") in (None, ""):
            c.execute("DELETE FROM inventory_lines WHERE inventory_id=? AND item_id=?", (iid, it["id"])); continue
        milli = 0 if qty_milli(x.get("counted"), "Quantité comptée", allow_zero=True) == 0 else to_base(c, it, x.get("counted"), x.get("unit"))[3]
        c.execute("""INSERT INTO inventory_lines(inventory_id,item_id,expected,counted,reason,counted_at) VALUES(?,?,?,?,?,?)
                     ON CONFLICT(inventory_id,item_id) DO UPDATE SET expected=excluded.expected,counted=excluded.counted,reason=excluded.reason,counted_at=excluded.counted_at""",
                  (iid, it["id"], it["qty"], milli, text(x, "reason", 200, False), now()))
    if d.get("note") is not None: c.execute("UPDATE inventories SET note=? WHERE id=?", (text(d, "note", 300, False), iid))
    if d.get("submit"):
        n = val(c, "SELECT COUNT(*) FROM inventory_lines WHERE inventory_id=?", (iid,))
        if not n: raise Err("Inventaire vide")
        c.execute("UPDATE inventories SET status='soumis',submitted_at=? WHERE id=?", (now(), iid))
        audit(c, u["id"], "inventaire_soumis", "inventory", iid, {"lignes": n})
    else:
        audit(c, u["id"], "inventaire_enregistre", "inventory", iid)
    return {"id": iid}


def review_inventory(c, u, d):
    need(u, "direction")
    iid = intid(d, "inventory_id"); action = d.get("action")
    inv = one(c, "SELECT * FROM inventories WHERE id=?", (iid,))
    if not inv or inv["status"] != "soumis": raise Err("Inventaire non soumis", 409)
    if action == "rejeter":
        c.execute("UPDATE inventories SET status='rejete',reviewed_by=?,reviewed_at=?,review_comment=? WHERE id=?", (u["id"], now(), text(d, "comment", 300, label="Commentaire"), iid))
    elif action == "approuver":
        for l in rows(c, "SELECT * FROM inventory_lines WHERE inventory_id=?", (iid,)):
            delta = l["counted"] - l["expected"]
            v = move(c, u, l["item_id"], "ajustement", delta, None, None, "inventory", iid, allow_clamp=True) if delta else 0
            c.execute("UPDATE inventory_lines SET applied_delta=?,applied_value=? WHERE id=?", (delta, v, l["id"]))
        c.execute("UPDATE inventories SET status='approuve',reviewed_by=?,reviewed_at=?,review_comment=? WHERE id=?", (u["id"], now(), text(d, "comment", 300, False), iid))
    else: raise Err("Action inconnue")
    audit(c, u["id"], "inventaire_" + action, "inventory", iid)
    return {"ok": True}


def inventory_detail(c, iid):
    inv = one(c, "SELECT v.*,u.display_name author,r.display_name reviewer FROM inventories v JOIN users u ON u.id=v.created_by LEFT JOIN users r ON r.id=v.reviewed_by WHERE v.id=?", (iid,))
    if not inv: raise Err("Inventaire inconnu", 404)
    inv["lines"] = rows(c, "SELECT l.*,i.name,i.base_unit,i.qty current_qty,CASE WHEN i.qty>0 THEN 1.0*i.value/i.qty ELSE i.last_cost/1000.0 END avg FROM inventory_lines l JOIN items i ON i.id=l.item_id WHERE inventory_id=? ORDER BY i.category,i.name", (iid,))
    for l in inv["lines"]:
        l["delta"] = l["counted"] - l["expected"]
        l["delta_value"] = l["applied_value"] if l["applied_value"] is not None else int(round(l["delta"] * l["avg"]))
        l["moved_since"] = l["current_qty"] != l["expected"] and inv["status"] in ("brouillon", "soumis")
    return inv


# ---------------------------------------------------------------- justificatifs
MAGIC = [(b"\xff\xd8\xff", "image/jpeg", "jpg"), (b"\x89PNG\r\n\x1a\n", "image/png", "png"), (b"%PDF-", "application/pdf", "pdf")]
OWNERS = {"reception": "receipts", "facture": "invoices", "avoir": "credit_notes", "paiement": "payments", "sortie": "issue_slips", "inventaire": "inventories", "demande": "payment_requests"}


def save_attachment(c, u, d):
    ot = d.get("owner_type")
    if ot not in OWNERS: raise Err("Type de pièce inconnu")
    if ot == "paiement": need(u, "direction")
    oid = intid(d, "owner_id")
    if not one(c, f"SELECT id FROM {OWNERS[ot]} WHERE id=?", (oid,)): raise Err("Document introuvable", 404)
    try: raw = base64.b64decode(str(d.get("data", "")), validate=True)
    except Exception: raise Err("Fichier illisible")
    if not raw: raise Err("Fichier vide")
    if len(raw) > 12 * 1024 * 1024: raise Err("Fichier trop lourd (12 Mo maximum)")
    kind = next(((m, e) for sig, m, e in MAGIC if raw.startswith(sig)), None)
    if not kind and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP": kind = ("image/webp", "webp")
    if not kind: raise Err("Format accepté : photo JPEG/PNG/WEBP ou PDF")
    sha = hashlib.sha256(raw).hexdigest()
    rel = f"justificatifs/{date.today():%Y/%m}/{sha[:16]}.{kind[1]}"
    p = D.DATA / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    if not p.exists():
        tmp = p.with_suffix(".tmp"); tmp.write_bytes(raw); tmp.replace(p)
    name = re.sub(r"[^\w .()-]", "_", text(d, "filename", 120, False) or f"piece.{kind[1]}")[:120]
    c.execute("INSERT INTO attachments(owner_type,owner_id,filename,mime,size,sha256,path,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?,?,?,?)",
              (ot, oid, name, kind[0], len(raw), sha, rel, u["id"], now()))
    aid = val(c, "SELECT last_insert_rowid()")
    audit(c, u["id"], "justificatif_ajoute", ot, oid, {"attachment": aid, "sha256": sha, "size": len(raw)})
    return {"id": aid}


def attachments_for(c, ot, oid):
    return rows(c, "SELECT a.id,a.filename,a.mime,a.size,a.uploaded_at,u.display_name who FROM attachments a JOIN users u ON u.id=a.uploaded_by WHERE owner_type=? AND owner_id=? ORDER BY a.id", (ot, oid))


# ---------------------------------------------------------------- rapports
def report(c, d):
    kind = d.get("period", "semaine")
    ref = day(d, "date", "Date", default=date.today().isoformat())
    if kind == "mois":
        s0 = date.fromisoformat(ref).replace(day=1)
        e0 = (s0.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
        start, end = s0.isoformat(), e0.isoformat()
    elif kind == "libre":
        start, end = day(d, "start", "Début"), day(d, "end", "Fin")
        if end < start: raise Err("La fin doit être après le début")
    else:
        kind = "semaine"; start, end = week_bounds(c, ref)
    e_ts = end + " 23:59:59"; s_ts = start + " 00:00:00"
    R = {"period": kind, "start": start, "end": end}
    R["achats"] = rows(c, """SELECT s.name supplier, COUNT(*) nb, SUM(r.total) total FROM receipts r JOIN suppliers s ON s.id=r.supplier_id
                            WHERE r.status='validee' AND r.doc_date BETWEEN ? AND ? GROUP BY s.id ORDER BY total DESC""", (start, end))
    R["achats_direction"] = val(c, "SELECT COALESCE(SUM(total),0) FROM receipts WHERE status='validee' AND paye_par='direction' AND doc_date BETWEEN ? AND ?", (start, end))
    R["factures"] = rows(c, """SELECT s.name supplier, COUNT(*) nb, SUM(i.amount) total FROM invoices i JOIN suppliers s ON s.id=i.supplier_id
                              WHERE i.status='active' AND i.kind='facture' AND i.doc_date BETWEEN ? AND ? GROUP BY s.id ORDER BY total DESC""", (start, end))
    R["paiements"] = rows(c, """SELECT s.name supplier, p.mode, COUNT(*) nb, SUM(p.amount) total FROM payments p JOIN invoices i ON i.id=p.invoice_id
                               JOIN suppliers s ON s.id=i.supplier_id LEFT JOIN payment_cancellations x ON x.payment_id=p.id
                               WHERE x.payment_id IS NULL AND p.paid_on BETWEEN ? AND ? GROUP BY s.id,p.mode ORDER BY s.name""", (start, end))
    cons = rows(c, """SELECT m.service, SUM(-m.value) total FROM stock_movements m WHERE m.kind IN ('sortie','retour_service')
                     AND m.created_at BETWEEN ? AND ? GROUP BY m.service""", (s_ts, e_ts))
    R["consommation"] = [{"service": k, "label": v, "total": next((x["total"] for x in cons if x["service"] == k), 0)} for k, v in SERVICES.items()]
    R["consommation_articles"] = rows(c, """SELECT i.name item,i.base_unit unit,m.service,SUM(-m.qty) qty,SUM(-m.value) total FROM stock_movements m JOIN items i ON i.id=m.item_id
                                         WHERE m.kind IN ('sortie','retour_service') AND m.created_at BETWEEN ? AND ? GROUP BY i.id,m.service ORDER BY i.name,m.service""", (s_ts, e_ts))
    R["achats_articles"] = rows(c, """SELECT i.name item,i.base_unit unit,COUNT(DISTINCT r.id) nb,SUM(l.qty) qty,SUM(l.total) total FROM receipt_lines l
                                    JOIN receipts r ON r.id=l.receipt_id JOIN items i ON i.id=l.item_id
                                    WHERE r.status='validee' AND r.doc_date BETWEEN ? AND ? GROUP BY i.id ORDER BY i.name""", (start, end))
    R["pertes"] = rows(c, """SELECT i.name item,i.base_unit unit,m.kind,SUM(-m.qty) qty,SUM(-m.value) total FROM stock_movements m JOIN items i ON i.id=m.item_id
                            WHERE m.kind IN ('perte','retour_fournisseur') AND m.created_at BETWEEN ? AND ? GROUP BY i.id,m.kind ORDER BY total DESC""", (s_ts, e_ts))
    R["ecarts"] = rows(c, """SELECT i.name item,i.base_unit unit,SUM(m.qty) qty,SUM(m.value) total FROM stock_movements m JOIN items i ON i.id=m.item_id
                            WHERE m.kind='ajustement' AND m.created_at BETWEEN ? AND ? GROUP BY i.id ORDER BY ABS(SUM(m.value)) DESC""", (s_ts, e_ts))
    debt = []
    for s in rows(c, "SELECT id,name FROM suppliers ORDER BY name"):
        inv = val(c, "SELECT COALESCE(SUM(amount),0) FROM invoices WHERE supplier_id=? AND status='active' AND doc_date<=?", (s["id"], end))
        cr = val(c, "SELECT COALESCE(SUM(c.amount),0) FROM credit_notes c JOIN invoices i ON i.id=c.invoice_id WHERE i.supplier_id=? AND i.status='active' AND c.doc_date<=?", (s["id"], end))
        pd = val(c, """SELECT COALESCE(SUM(p.amount),0) FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN payment_cancellations x ON x.payment_id=p.id
                      WHERE x.payment_id IS NULL AND i.supplier_id=? AND i.status='active' AND p.paid_on<=?""", (s["id"], end))
        if inv - cr - pd: debt.append({"supplier": s["name"], "total": inv - cr - pd})
    R["dettes"] = debt
    R["stock_debut"] = val(c, "SELECT COALESCE(SUM(value),0) FROM stock_movements WHERE created_at<?", (s_ts,))
    R["stock_fin"] = val(c, "SELECT COALESCE(SUM(value),0) FROM stock_movements WHERE created_at<=?", (e_ts,))
    R["entrees_stock"] = val(c, "SELECT COALESCE(SUM(value),0) FROM stock_movements WHERE kind IN ('reception','annulation_reception') AND created_at BETWEEN ? AND ?", (s_ts, e_ts))
    R["alertes"] = rows(c, "SELECT name,base_unit unit,qty,min_qty FROM items WHERE active=1 AND min_qty>0 AND qty<=min_qty ORDER BY name")
    R["totaux"] = {
        "achats": sum(x["total"] for x in R["achats"]), "factures": sum(x["total"] for x in R["factures"]),
        "paiements": sum(x["total"] for x in R["paiements"]), "consommation": sum(x["total"] for x in R["consommation"]),
        "pertes": sum(x["total"] for x in R["pertes"]), "ecarts": sum(x["total"] for x in R["ecarts"]), "dettes": sum(x["total"] for x in debt)}
    # contrôle : stock début + entrées − consommation − pertes + écarts = stock fin
    R["controle"] = R["stock_debut"] + R["entrees_stock"] - R["totaux"]["consommation"] - R["totaux"]["pertes"] + R["totaux"]["ecarts"] - R["stock_fin"]
    return R


def item_summary(c, iid, d):
    """Bilan d'un article sur une période (dates du bon pour les achats) : quantités achetées, montant, prix moyen,
    par mois et par fournisseur, et sorties par service. Sans date de début = depuis le premier achat."""
    it = one(c, "SELECT id,name,base_unit FROM items WHERE id=?", (iid,))
    if not it: raise Err("Article inconnu", 404)
    start = day(d, "start", "Début", required=False) or "2000-01-01"
    end = day(d, "end", "Fin", required=False) or date.today().isoformat()
    if end < start: raise Err("La fin doit être après le début")
    base = """FROM receipt_lines l JOIN receipts r ON r.id=l.receipt_id JOIN suppliers s ON s.id=r.supplier_id
              WHERE l.item_id=? AND r.status='validee' AND r.doc_date BETWEEN ? AND ?"""
    a = (iid, start, end)
    tot = one(c, "SELECT COUNT(DISTINCT r.id) nb, COALESCE(SUM(l.qty),0) qty, COALESCE(SUM(l.total),0) total, MIN(r.doc_date) premier, MAX(r.doc_date) dernier " + base, a)
    mois = rows(c, "SELECT substr(r.doc_date,1,7) mois, COUNT(DISTINCT r.id) nb, SUM(l.qty) qty, SUM(l.total) total " + base + " GROUP BY mois ORDER BY mois DESC", a)
    fourn = rows(c, "SELECT s.name supplier, COUNT(DISTINCT r.id) nb, SUM(l.qty) qty, SUM(l.total) total " + base + " GROUP BY s.id ORDER BY qty DESC", a)
    bons = rows(c, "SELECT r.id, r.doc_date, r.number, s.name supplier, l.qty, l.qty_entered, l.unit_name, l.unit_price, l.total " + base + " ORDER BY r.doc_date DESC, r.id DESC LIMIT 200", a)
    sorties = rows(c, """SELECT service, SUM(-qty) qty, SUM(-value) total FROM stock_movements WHERE item_id=? AND kind IN ('sortie','retour_service')
                        AND created_at BETWEEN ? AND ? GROUP BY service ORDER BY qty DESC""", (iid, start + " 00:00:00", end + " 23:59:59"))
    pertes = one(c, """SELECT COALESCE(SUM(-qty),0) qty, COALESCE(SUM(-value),0) total FROM stock_movements WHERE item_id=? AND kind='perte'
                      AND created_at BETWEEN ? AND ?""", (iid, start + " 00:00:00", end + " 23:59:59"))
    return {"item": it, "start": start if start != "2000-01-01" else (tot["premier"] or end), "end": end, "achats": tot, "par_mois": mois,
            "par_fournisseur": fourn, "bons": bons, "sorties": [dict(x, label=SERVICES.get(x["service"], x["service"] or "")) for x in sorties], "pertes": pertes}


def dashboard(c, u):
    today = date.today().isoformat()
    ws, we = week_bounds(c, today)
    rep = report(c, {"period": "semaine", "date": today})
    return {
        "stock_value": val(c, "SELECT COALESCE(SUM(value),0) FROM items"),
        "nb_items": val(c, "SELECT COUNT(*) FROM items WHERE active=1"),
        "alertes": rep["alertes"], "semaine": {"start": ws, "end": we, "achats": rep["totaux"]["achats"], "consommation": rep["consommation"],
                                               "paiements": rep["totaux"]["paiements"], "pertes": rep["totaux"]["pertes"]},
        "caisses": cash_boxes(c),
        "dette_totale": sum(x["due"] for x in invoices_payable(c)),
        "demandes": rows(c, "SELECT status,COUNT(*) n FROM payment_requests WHERE status IN ('brouillon','soumise','a_corriger','approuvee','partiellement_payee') GROUP BY status"),
        "inventaires_a_valider": val(c, "SELECT COUNT(*) FROM inventories WHERE status='soumis'"),
        "factures_sans_bon": val(c, "SELECT COUNT(*) FROM invoices i WHERE status='active' AND kind='facture' AND NOT EXISTS(SELECT 1 FROM invoice_receipts WHERE invoice_id=i.id)"),
        "bons_sans_facture": val(c, "SELECT COUNT(*) FROM receipts r WHERE status='validee' AND paye_par NOT IN ('direction','jolie_vue') AND NOT EXISTS(SELECT 1 FROM invoice_receipts WHERE receipt_id=r.id)"),
    }
