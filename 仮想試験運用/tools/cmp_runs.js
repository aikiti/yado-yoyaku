// 流し直しの結果くらべ（直す前と直したあとの ideal.json・recorded.json の違いを出す。違いがねらった所だけかを見る）
//   node 仮想試験運用/tools/cmp_runs.js <前のフォルダ> <今のフォルダ>
// 前のフォルダは、直す前に 仮想試験運用/node_run/ideal.json と recorded.json を写しておいたもの
'use strict';
const fs=require('fs'),path=require('path');const [a,b]=process.argv.slice(2);
for(const f of ['ideal.json','recorded.json']){
  const A=JSON.parse(fs.readFileSync(path.join(a,f),'utf8')),B=JSON.parse(fs.readFileSync(path.join(b,f),'utf8'));
  const keys=[...new Set([...Object.keys(A),...Object.keys(B)])];
  console.log('== '+f+' の項目:',keys.join(','));
  const skip=/^(seconds|wrongFixes|startedAt|at|when)$/;
  const diff=[];
  const walk=(x,y,p)=>{if(diff.length>60)return;if(typeof x!==typeof y||x===null||y===null||typeof x!=='object'){if(x!==y)diff.push(p+': '+JSON.stringify(x===undefined?null:x).slice(0,120)+' → '+JSON.stringify(y===undefined?null:y).slice(0,160));return;}
    const ks=[...new Set([...Object.keys(x),...Object.keys(y)])];ks.forEach(k=>{if(skip.test(k))return;walk(x[k],y[k],p+'/'+k);});};
  walk(A,B,'');
  console.log('違い',diff.length,'か所');diff.slice(0,25).forEach(d=>console.log('  ',d));
}
