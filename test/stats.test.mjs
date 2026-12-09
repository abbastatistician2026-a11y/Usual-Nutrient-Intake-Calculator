import { lgamma, digamma, trigamma, pnorm, qnorm, gammaQ, qgamma } from '../src/stats/special.js';
import { shapiroWilk, skewness, kurtosis, fitGamma } from '../src/stats/describe.js';
import { fitLMM } from '../src/stats/lmm.js';
import { fitGammaGLMM } from '../src/stats/gammaGlmm.js';
import { fitBetaBinomial, fitBinomial } from '../src/stats/betabinom.js';
const ok=(name,a,b,tol=1e-8)=>{const pass=Math.abs(a-b)<=tol*Math.max(1,Math.abs(b));console.log((pass?'PASS':'FAIL'),name,a,b); if(!pass) process.exitCode=1;};
ok('lgamma(10)',lgamma(10),Math.log(362880));
ok('lgamma(0.3)',lgamma(0.3),1.0957979948180756,1e-12);
ok('digamma(1)',digamma(1),-0.5772156649015329,1e-12);
ok('trigamma(1)',trigamma(1),Math.PI**2/6,1e-12);
ok('trigamma(0.5)',trigamma(0.5),Math.PI**2/2,1e-12);
ok('pnorm(-3)',pnorm(-3),0.0013498980316301,1e-10);
ok('pnorm(1.96)',pnorm(1.96),0.9750021048517795,1e-12);
ok('pnorm(-10)',pnorm(-10)/7.619853024160527e-24,1,1e-8);
ok('qnorm(.975)',qnorm(.975),1.959963984540054,1e-12);
import {gammaP} from '../src/stats/special.js'; ok('qgamma', gammaP(2.5, qgamma(0.3,2.5,1.5)*1.5), 0.3, 1e-10);
// R: shapiro.test(c(2.1,3.4,1.9,5.6,4.4,3.3,2.8,7.9,1.2,3.0,4.1,2.2)) -> W = 0.88672, p-value = 0.1072 (computed reference below)
const x=[2.1,3.4,1.9,5.6,4.4,3.3,2.8,7.9,1.2,3.0,4.1,2.2];
console.log('SW', shapiroWilk(x));
console.log('SW n=4', shapiroWilk([1,2,3,10]));
console.log('skew',skewness(x),'kurt',kurtosis(x));
// simulate LMM
let seed=42; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648; return seed/2147483648;};
const rn=()=>{let u=0,v=0;while(!u)u=rnd();v=rnd();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);};
const rgamma=(k)=>{ // Marsaglia-Tsang
 if(k<1){return rgamma(k+1)*Math.pow(rnd(),1/k);} const d=k-1/3,c=1/Math.sqrt(9*d); while(true){let x,v;do{x=rn();v=1+c*x;}while(v<=0);v=v*v*v;const u=rnd(); if(Math.log(u)<0.5*x*x+d-d*v+d*Math.log(v)) return d*v;}};
const y=[],X=[],g=[], yg=[];
for(let i=0;i<400;i++){const b=rn()*0.4; for(let j=0;j<2;j++){ y.push(6+b+rn()*0.5+(j==1?0.2:0)); X.push([1,j]); g.push('p'+i);
  const mu=Math.exp(6+b+(j==1?0.2:0)); const nu=3; yg.push(rgamma(nu)*mu/nu);} }
let t=Date.now(); const f=fitLMM(y,X,g); console.log('LMM',f.beta,f.sigma2b,f.sigma2w,f.aic,Date.now()-t,'ms');
t=Date.now(); const gf=fitGammaGLMM(yg,X,g,{nAGQ:15}); console.log('GLMM',gf.beta,gf.sigma2b,gf.shape,gf.aic,gf.converged,Date.now()-t,'ms', gf.seBeta);
const gl=fitGammaGLMM(yg,X,g,{nAGQ:1}); console.log('Laplace',gl.beta,gl.sigma2b,gl.shape,gl.aic);
const lf=fitLMM(yg.map(Math.log),X,g,{reml:false}); console.log('lognormal AIC',lf.aic+2*yg.reduce((a,v)=>a+Math.log(v),0));
// beta-binomial
const k=[],n=[]; for(let i=0;i<300;i++){ const p=Math.min(0.999,Math.max(0.001,(rnd()+rnd())/2)); let c=0; for(let j=0;j<4;j++) if(rnd()<p) c++; k.push(c); n.push(4);}
console.log('BB',fitBetaBinomial(k,n),fitBinomial(k,n).aic);
