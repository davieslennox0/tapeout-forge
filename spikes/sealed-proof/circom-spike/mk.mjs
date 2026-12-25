import {writeFileSync} from "node:fs";
const [,,name,ws]=process.argv;const w=+ws;let nIn,g=[],f;const N=(a,b)=>{g.push([a,b]);return 1+nIn+g.length};
if(name==="maj"){nIn=3;const x=N(2,3),y=N(2,4),z=N(3,4);const p=N(x,y);const q=N(p,p);N(q,z);f=x=>((x&1)+(x>>1&1)+(x>>2&1))>=2?1:0}
else{nIn=2*w+2;const inv=a=>N(a,a);let lt;for(let i=0;i<w;i++){const d=2+i,l=2+w+i;const x=N(inv(d),l);if(!i){lt=inv(x);continue}const o=N(d,inv(l));lt=N(x,N(o,lt))}const c=N(inv(2+2*w),inv(3+2*w));const s=inv(c);N(s,inv(lt));const m=(1<<w)-1;f=x=>((x&m)<(x>>w&m)||x>>2*w&1||x>>2*w+1&1)?1:0}
const G=g.length,R=1<<nIn,W0=2+nIn,B=240;const col=[...Array(W0)].map((_,k)=>[...Array(R)].map((_,r)=>k===0?0:k===1?1:r>>(k-2)&1));
const build=gs=>{const c=col.map(x=>x);const a=[],b=[];for(const [p,q] of gs){a.push(c[p]);b.push(c[q]);c.push(c[p].map((v,r)=>1-v*c[q][r]))}return{a,b,out:c.at(-1)}};
const tbl=[...Array(R)].map((_,r)=>f(r));const good=build(g);if(good.out.some((v,r)=>v!==tbl[r]))throw "bad circuit";
const pack=t=>{const o=[];for(let l=0;l*B<R;l++){let v=0n;for(let r=l*B;r<R&&r<(l+1)*B;r++)if(t[r])v+=1n<<BigInt(r-l*B);o.push(v.toString())}return o};
const oh=i=>[...Array(W0+G)].map((_,k)=>k===i?1:0);const inp=gs=>{const e=build(gs);return{table:pack(tbl),sa:gs.map(x=>oh(x[0])),sb:gs.map(x=>oh(x[1])),a:e.a,b:e.b}};
writeFileSync(`${name}${ws??""}.json`,JSON.stringify(inp(g)));let bad=structuredClone(g);bad[1]=[bad[1][0]===2?3:2,bad[1][1]];writeFileSync(`${name}${ws??""}_bad.json`,JSON.stringify(inp(bad)));
writeFileSync(`${name}${ws??""}.circom`,`pragma circom 2.1.0;\ninclude "u.circom";\ncomponent main {public [table]} = Circuit(${nIn},${G});\n`);console.log(name,ws??"","inputs",nIn,"gates",G,"rows",R);
