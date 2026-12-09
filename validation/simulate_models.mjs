import { fitLMM } from '../src/stats/lmm.js';
import { fitGammaGLMM } from '../src/stats/gammaGlmm.js';
import { fitBetaBinomial } from '../src/stats/betabinom.js';
import fs from 'fs';
let seed=7; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648; return seed/2147483648;};
const rn=()=>{let u=0,v=0;while(!u)u=rnd();v=rnd();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);};
const rgamma=(k)=>{ if(k<1){return rgamma(k+1)*Math.pow(rnd(),1/k);} const d=k-1/3,c=1/Math.sqrt(9*d); while(true){let x,v;do{x=rn();v=1+c*x;}while(v<=0);v=v*v*v;const u=rnd(); if(Math.log(u)<0.5*x*x+d-d*v+d*Math.log(v)) return d*v;}};
const rows=['id,inst,y,k']; const y=[],X=[],g=[],k=[],n=[];
for(let i=0;i<150;i++){const b=rn()*0.5; const nr=1+Math.floor(rnd()*3); let kk=0; for(let j=0;j<nr;j++){const mu=Math.exp(3+b+(j>0?0.3:0)); const v=rgamma(1.8)*mu/1.8; y.push(v);X.push([1,j>0?1:0]);g.push('p'+i); rows.push(`p${i},${j>0?1:0},${v},0`); if(rnd()<0.6) kk++;} k.push(kk); n.push(nr);}
fs.writeFileSync('./sim.csv',rows.join('\n'));
fs.writeFileSync('./bb.csv','k,n\n'+k.map((v,i)=>v+','+n[i]).join('\n'));
const l=fitLMM(y.map(Math.log),X,g); console.log('LMM REML beta',l.beta,'vb',l.sigma2b,'vw',l.sigma2w,'crit',l.criterion);
const lm=fitLMM(y.map(Math.log),X,g,{reml:false}); console.log('LMM ML logLik',lm.logLik);
for (const q of [1,15]) {const gf=fitGammaGLMM(y,X,g,{nAGQ:q}); console.log('GLMM nAGQ',q,gf.beta,'vb',gf.sigma2b,'shape',gf.shape,'logLik',gf.logLik, gf.seBeta);}
const bb=fitBetaBinomial(k,n); console.log('BB',bb.alpha,bb.beta,bb.logLik);
