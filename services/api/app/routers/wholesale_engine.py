"""Offline wholesale property analysis engine."""
import math
import statistics
from datetime import date
from urllib.parse import urlencode

def num(x):
    try:
        v=float(x); return v if math.isfinite(v) else 0
    except (ValueError,TypeError): return 0

def distance(a,b):
    if any(x.get(k) is None for x in (a,b) for k in ('latitude','longitude')): return math.inf
    lat1,lat2=map(math.radians,[float(a['latitude']),float(b['latitude'])]); dl=math.radians(float(b['longitude'])-float(a['longitude']))
    z=math.sin((lat2-lat1)/2)**2+math.cos(lat1)*math.cos(lat2)*math.sin(dl/2)**2
    return 3958.8*2*math.asin(min(1,math.sqrt(z)))

def analyze(listings,sales,a):
    from collections import defaultdict
    groups=defaultdict(set)
    for s in sales:
        price=num(s.get('lastSalePrice')); day=str(s.get('lastSaleDate') or '')[:10]
        if price>0 and day and s.get('formattedAddress'):
            groups[(price,day)].add(s['formattedAddress'])
    suspect={k for k,v in groups.items() if len(v)>=3}
    rows=[]; evidence=[]
    for p in listings:
        price=num(p.get('price')); sqft=num(p.get('squareFootage'))
        if p.get('status')!='Active' or not 0<price<=a.max_price or sqft<=0: continue
        matches=[]; seen=set(); excluded=0
        for s in sales:
            sid=s.get('id') or s.get('formattedAddress'); ss=num(s.get('squareFootage')); sp=num(s.get('lastSalePrice'))
            if not sid or sid in seen or sid==p.get('id') or s.get('formattedAddress')==p.get('formattedAddress') or sp<=0 or not .75*sqft<=ss<=1.25*sqft: continue
            if s.get('propertyType')!=p.get('propertyType'): continue
            if any(p.get(k) is not None and s.get(k) is not None and abs(num(p[k])-num(s[k]))>1 for k in ('bedrooms','bathrooms')): continue
            try: age=(date.today()-date.fromisoformat(s['lastSaleDate'][:10])).days
            except (KeyError,TypeError,ValueError): continue
            d=distance(p,s)
            if not 0<=age<=180 or d>3: continue
            seen.add(sid)
            if (sp,str(s['lastSaleDate'])[:10]) in suspect:
                excluded+=1; continue
            matches.append((d,age,sp/ss,s))
        matches.sort(key=lambda x:(x[0],x[1]))
        # Prefer close evidence; widen only if fewer than three matches.
        for radius in (.5,1,2,3):
            subset=[m for m in matches if m[0]<=radius]
            if len(subset)>=3: break
        matches=subset[:8]
        if len(matches)>=3:
            center=statistics.median(m[2] for m in matches)
            matches=[m for m in matches if .55*center<=m[2]<=1.45*center]
        proxy=statistics.median(m[2] for m in matches)*sqft if len(matches)>=3 else None
        flags=[]
        if excluded: flags.append('possible grouped sales excluded')
        if price<20000 or (proxy and price<.25*proxy): flags.append('extreme asking price; verify auction/title/listing')
        text=' '.join(str(p.get(k) or '') for k in ('description','listingDescription','remarks')).lower()
        for term in ('auction','starting bid','fire damage','condemned','cash only','land only','tear down'):
            if term in text: flags.append('listing text: '+term)
        if not text: flags.append('listing remarks unavailable')
        quality='insufficient' if proxy is None else ('stronger' if len(matches)>=5 and max(m[0] for m in matches)<=1 else 'limited')
        if quality=='limited': flags.append('limited comparable evidence')
        row={'address':p.get('formattedAddress'),'asking_price':price,'sqft':sqft,'days_on_market':p.get('daysOnMarket'),'sold_comp_count':len(matches),'market_value_proxy':None,'verified_arv':None,'rehab_assumption':a.repair,'buyer_purchase_closing_estimate':None,'buyer_resale_cost_estimate':None,'buyer_max_price_proxy':None,'max_seller_offer_for_target_fee':None,'net_assignment_at_asking_proxy':None,'net_margin_at_asking_pct':None,'required_seller_discount_pct':None,'downside_net':None,'upside_net':None,'downside_max_seller_offer':None,'comp_quality':quality,'excluded_grouped_sales':excluded,'flags':'; '.join(flags),'status':'insufficient sold comps' if proxy is None else 'provisional only; verify renovated comps and repairs'}
        if proxy is not None:
            def ceiling(value,repair): return max(0,(value*(1-a.resale_rate-a.investor_margin)-repair-a.holding)/(1+a.buy_rate))
            base=ceiling(proxy,a.repair); low=ceiling(proxy*.9,a.repair+25000); high=ceiling(proxy*1.1,max(0,a.repair-15000))
            net=base-price-a.own_cost; mao=max(0,base-a.own_cost-a.target_fee)
            row.update(market_value_proxy=round(proxy),buyer_purchase_closing_estimate=round(base*a.buy_rate),buyer_resale_cost_estimate=round(proxy*a.resale_rate),buyer_max_price_proxy=round(base),max_seller_offer_for_target_fee=round(mao),net_assignment_at_asking_proxy=round(net),net_margin_at_asking_pct=round(100*net/price,2),required_seller_discount_pct=round(100*max(0,price-mao)/price,2),downside_net=round(low-price-a.own_cost),upside_net=round(high-price-a.own_cost),downside_max_seller_offer=round(max(0,low-a.own_cost-a.target_fee)))
            risky=any(f.startswith(('extreme','listing text:')) for f in flags)
            row['status']='verify listing anomaly' if risky else ('limited evidence' if quality=='limited' else ('positive downside screen' if row['downside_net']>=a.target_fee else 'negotiation or further verification needed'))
        rows.append(row)
        for d,age,pps,s in matches: evidence.append({'subject':row['address'],'comp_address':s.get('formattedAddress'),'sale_price':s.get('lastSalePrice'),'sale_date':s.get('lastSaleDate'),'sqft':s.get('squareFootage'),'distance_miles':round(d,2),'condition':'unverified','source':'RentCast property records','source_id':s.get('id')})
    rank_rows(rows, a.target_fee, a.own_cost)
    return rows,evidence

def rank_rows(rows, target, own_cost):
    for r in rows:
        net=r['net_assignment_at_asking_proxy']
        flags=r.get('flags') or ''
        risk=any(x in flags for x in ('extreme asking price','listing text:'))
        buyer=r['buyer_max_price_proxy']
        feasible=buyer is not None and buyer>own_cost+target
        discount=r['required_seller_discount_pct']
        r['gross_assignment_spread_at_asking']=None if buyer is None else round(buyer-r['asking_price'])
        r['wholesaler_expenses']=own_cost
        r['target_net_income']=target
        r['required_seller_discount_dollars']=None if not feasible else round(max(0,r['asking_price']-r['max_seller_offer_for_target_fee']))
        if net is None:
            category='Insufficient evidence'
        elif risk and (net>0 or feasible):
            category='Verification required'
        elif net>=target:
            category='Meets target provisionally'
        elif net>0:
            category='Positive but below target'
        elif feasible and discount<=30:
            category='Negotiation candidate'
        else:
            category='Not viable under assumptions'
        r['category']=category
        r['status']=category+'; ARV and repairs unverified'
        r['listing_search_url']='https://www.google.com/search?'+urlencode({'q':r['address']+' real estate listing'})
    order={'Meets target provisionally':0,'Positive but below target':1,'Verification required':2,'Negotiation candidate':3,'Not viable under assumptions':4,'Insufficient evidence':5}
    rows.sort(key=lambda r:(order[r['category']], -(r['net_assignment_at_asking_proxy'] if r['net_assignment_at_asking_proxy'] is not None else -math.inf), -(r['downside_net'] if r['downside_net'] is not None else -math.inf)))
    return rows
