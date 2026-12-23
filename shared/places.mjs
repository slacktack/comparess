// Indian places go by old and new names; every source picks its own.
const ALIAS = {
  bengaluru: 'bangalore', bengaluruurban: 'bangalore', bangaloreurban: 'bangalore', bengalururural: 'bangalorerural',
  newdelhi: 'delhi', nctofdelhi: 'delhi', gurugram: 'gurgaon', allahabad: 'prayagraj', baroda: 'vadodara',
  vizag: 'visakhapatnam', vishakapatnam: 'visakhapatnam', vishakhapatnam: 'visakhapatnam',
  bombay: 'mumbai', mumbaicity: 'mumbai', mumbaisuburban: 'mumbai', calcutta: 'kolkata', madras: 'chennai', poona: 'pune',
  mangaluru: 'mangalore', mysuru: 'mysore', belagavi: 'belgaum', kalaburagi: 'gulbarga', shivamogga: 'shimoga', tumakuru: 'tumkur',
  vijayapura: 'bijapur', ballari: 'bellary', chikkamagaluru: 'chikmagalur', ysr: 'cuddapah', kadapa: 'cuddapah', ysrkadapa: 'cuddapah',
  trivandrum: 'thiruvananthapuram', calicut: 'kozhikode', trichy: 'tiruchirappalli', ahmadabad: 'ahmedabad', hugli: 'hooghly',
  chhatrapatisambhajinagar: 'aurangabad', dharashiv: 'osmanabad', nasik: 'nashik',
  orissa: 'odisha', chattisgarh: 'chhattisgarh', chhatisgarh: 'chhattisgarh', pondicherry: 'puducherry',
};
const slim = s => String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
export const norm = s => ALIAS[slim(s)] ?? slim(s);
