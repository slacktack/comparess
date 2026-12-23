# Usage: python3 handbook.py <folder with Part I-IV .xlsx> <out.json> <file holding the zip URL>
import sys,re,json,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from xlsx import sheets
hb,out=sys.argv[1],sys.argv[2]
URL=re.search(r'"(https://irdai[^"]*Statistics\+2024-25\.zip[^"]*)"',open(sys.argv[3]).read()).group(1)
cache={}
def table(part,no):
    if part not in cache: cache[part]={n.strip():r for n,r in sheets(f'{hb}/Part {part}.xlsx')}
    return cache[part][str(no)]
def num(v):
    try: return float(v)
    except: return None
def r2(v,mul=1): v=num(v); return None if v is None else round(v*mul,2)
LIFE=['acko','aditya','ageas|aegas','aviva','axis max','bajaj','bandhan','bharti','canara','credit access','edelweiss','exide','future','go ?digit','hdfc','icici','india ?first','kotak','lic|life insurance corporation','pnb','pramerica','reliance','sahara','sbi','shriram','star union','tata']
GEN=['acko','aditya','agriculture','bajaj','bharti','care','cholamandalam','ecgc','future','galaxy','general insurance corporation','digit','hdfc ergo health','hdfc','icici','iffco','kshema','liberty','magma','manipal','narayana','national','navi','niva','raheja','reliance health','reliance','royal','sbi','shriram','star','tata','new india','oriental','united','universal','zuno|edelweiss','kotak']
def key(s,kind):
    for k in (LIFE if kind=='life' else GEN):
        if re.search(r'\b(%s)'%k,s.lower()): return k
    raise SystemExit('unmatched insurer: '+s)
db={}
def rec(kind,name):
    name=' '.join(re.sub(r'[\^#*@$~%]+','',name).split())
    return db.setdefault((kind,key(name,kind)),{'name':name,'type':kind})
def rows(t,namecol='B'):
    for r in t:
        a=r.get('A' if namecol=='B' else 'AS','')
        if re.fullmatch(r'\d+(\.0)?',a.strip()) and r.get(namecol) or '^^' in r.get(namecol,''): yield r[namecol],r
for n,r in rows(table('I',15)):
    total,paid=num(r.get('BO')),num(r.get('BQ'))
    if total: rec('life',n)['individual_death_claims']={'fy':'2024-25','claims':int(total),'paid':int(paid),'repudiated':r2(r.get('BS')),'rejected':r2(r.get('BU')),'pending':r2(r.get('BY')),'settlement_ratio_pct':round(paid/total*100,2),'table':15}
for n,r in rows(table('I',23)):
    if num(r.get('AP')) is not None: rec('life',n)['solvency_ratio']={'as_at':'2025-03-31','value':r2(r['AP']),'table':23}
for n,r in rows(table('I',37)):
    if num(r.get('AM')) is not None: rec('life',n)['grievances']={'fy':'2024-25','opening':r2(r.get('AL')),'reported':r2(r['AM']),'resolved':r2(r.get('AN')),'closing':r2(r.get('AO')),'table':37}
for n,r in rows(table('II',49)):
    if num(r.get('AQ')) is not None: rec('general_health',n)['solvency_ratio']={'as_at':'2025-03-31','value':r2(r['AQ']),'table':49}
for n,r in rows(table('II',53)):
    o,i,p=num(r.get('AY')),num(r.get('AZ')),num(r.get('BA'))
    if p: rec('general_health',n)['claims_all_lines']={'fy':'2024-25','opening':int(o or 0),'intimated':int(i or 0),'paid':int(p),'repudiated':r2(r.get('BB')),'closed':r2(r.get('BC')),'closing':r2(r.get('BD')),'paid_share_pct':round(p/((o or 0)+(i or 0))*100,2),'paid_share_basis':'estimated: paid / (opening + intimated)','paid_within_3_months_pct_of_paid':r2(r.get('BE')),'table':53}
for n,r in rows(table('II',56),'AT'):
    if num(r.get('AV')) is not None: rec('general_health',n)['grievances']={'fy':'2024-25','opening':r2(r.get('AU')),'reported_including_opening':r2(r['AV']),'attended':r2(r.get('AW')),'closing':r2(r.get('AX')),'table':56}
for n,r in rows(table('II',44)):
    v={k:r2(r.get(c)) or None for k,c in (('motor','CW'),('health','ED'),('all','GR'))}
    if any(v.values()): rec('general_health',n)['incurred_claim_ratio_pct']={'fy':'2024-25',**v,'table':44}
for n,r in rows(table('III',62)):
    v={k:r2(r.get(c),100) for k,c in (('group','EM'),('individual_floater','EP'),('individual_non_floater','ES'),('total','EV'))}
    if any(v.values()): rec('general_health',n)['health_incurred_claim_ratio_pct']={'fy':'2024-25',**v,'table':62}
def cn(c):
    n=0
    for ch in c: n=n*26+ord(ch)-64
    return n
for no,label in ((63,'personal_accident'),(64,'overseas_travel'),(65,'domestic_travel')):
    t=table('III',no)
    last=max((k for r in t for k,v in r.items() if v.strip()=='Incurred Claims Ratio'),key=cn)
    hdr=[r for r in t if '2024-25' in r.values()]
    assert hdr,no
    for n,r in rows(t):
        if num(r.get(last)): rec('general_health',n)[label+'_incurred_claim_ratio_pct']={'fy':'2024-25','value':r2(r[last],100),'table':no}
# table 80: an insurer name starts a block; its Total row carries the counts
cur=None
for r in table('III',78):
    if r.get('A') and r.get('B')=='Andhra Pradesh': cur=r['A']
    if r.get('B')=='Total' and cur:
        s=lambda cols: int(sum(num(r.get(c)) or 0 for c in cols))
        d,tp=s('CDEF'),s('STUV')
        if d or tp: rec('general_health','Bajaj Allianz' if cur.startswith('BAJAJ') else cur)['network_providers']={'fy':'2024-25','direct_rohini_registered':d,'tripartite_via_tpa_rohini_registered':tp,'note':'as filed by insurer; the two columns overlap, do not add','table':80}
        cur=None
ins=sorted(db.values(),key=lambda x:(x['type'],x['name']))
json.dump({'source_url':URL,'source':'IRDAI Handbook on Indian Insurance Statistics 2024-25 (xlsx inside zip)','checked_on':'2026-12-23','basis':'published','note':'Ratios with paid_share or settlement_ratio are computed from published counts. Missing field = not filed or not matched; treat as unknown.','insurers':ins},open(out,'w'),indent=1,ensure_ascii=False)
from collections import Counter
print(len(ins),Counter(x['type'] for x in ins))
for x in ins: print(x['type'][:1],x['name'][:42],'|',','.join(k.split('_')[0] for k in x if k not in('name','type')))
assert any(x.get('individual_death_claims',{}).get('paid')==848145 for x in ins)

# Table 18: share of settled death claims paid within 90 days.
rows=[r for n,rr in sheets(f'{hb}/Part I.xlsx') if n.strip()=='18' for r in rr]
names=[r for r in rows if r.get('A','').strip()=='Particulars'][0]
years=rows[rows.index(names)+1]
get=lambda label:[r for r in rows if r.get('A','').strip()==label][0]
a,b,t=get('Within 30 Days of Intimation'),get('31 to 90 Days'),get('Total Claims Settled')
heads=sorted((c for c in names if c!='A'),key=cn)
d=json.load(open(out)); n=0
for h,nxt in zip(heads,heads[1:]):
    if 'TOTAL' in names[h]: continue
    col=max((c for c in years if cn(h)<=cn(c)<cn(nxt) and years[c]=='2024-25'),key=cn,default=None)
    if not col or not float(t.get(col,0)): continue
    k=key(names[h],'life')
    for x in d['insurers']:
        if x['type']=='life' and key(x['name'],'life')==k:
            x['claims_within_3_months']={'fy':'2024-25','pct_of_settled':round((float(a.get(col,0))+float(b.get(col,0)))/float(t[col])*100,2),'table':18}; n+=1
            if 'individual_death_claims' in x: assert int(float(t[col]))==x['individual_death_claims']['paid'],(x['name'],t[col])
print(n)
json.dump(d,open(out,'w'),indent=1,ensure_ascii=False)
