import zipfile,sys,re,xml.etree.ElementTree as ET
N='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
def sheets(path):
    z=zipfile.ZipFile(path)
    ss=[''.join(t.text or '' for t in si.iter(N+'t')) for si in ET.fromstring(z.read('xl/sharedStrings.xml'))] if 'xl/sharedStrings.xml' in z.namelist() else []
    rels={r.get('Id'):r.get('Target') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
    for s in ET.fromstring(z.read('xl/workbook.xml')).iter(N+'sheet'):
        t=rels[s.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')].lstrip('/')
        t=t if t.startswith('xl/') else 'xl/'+t
        rows=[]
        for r in ET.fromstring(z.read(t)).iter(N+'row'):
            d={}
            for c in r.iter(N+'c'):
                v=c.find(N+'v'); col=re.match('[A-Z]+',c.get('r')).group()
                if v is not None: d[col]=ss[int(v.text)] if c.get('t')=='s' else v.text
                elif c.get('t')=='inlineStr': d[col]=''.join(x.text or '' for x in c.iter(N+'t'))
            if d: rows.append(d)
        yield s.get('name'),rows
