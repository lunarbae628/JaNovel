import {resolveRecord,defaultRecordKey} from './model.js';
export function comparisonSearch(search,reference,target){const params=new URLSearchParams(search);params.set('record',reference);params.set('target',target);params.set('compare','1');return params.toString();}
export function comparisonReference(q,basisKey){
 const basis=resolveRecord(q,basisKey),branch=q.branches.find(item=>item.id===basis.branchId);
 const keys=branch.snapshotIds.map(id=>'snapshot:'+id),index=keys.indexOf(basisKey);
 const previous=keys.slice(0,index<0?keys.length:index).reverse();
 const candidates=[...previous,'draft:'+branch.id,
  ...q.branches.filter(item=>item.id!==branch.id).map(item=>defaultRecordKey(q,item.id)),
  ...q.snapshots.map(item=>'snapshot:'+item.id).reverse(),
 ].filter(key=>key!==basisKey);
 return candidates.find(key=>resolveRecord(q,key).text!==basis.text)??candidates[0]??null;
}
export function optionView(q,params){
 const read=key=>{try{return key?resolveRecord(q,key):null}catch{return null}};
 const recordKey=params.get('record'),reference=read(recordKey),comparing=params.get('compare')==='1',target=comparing?read(params.get('target')):null;
 const branchId=target?.branchId||reference?.branchId||q.branches.find(b=>b.id===q.activeBranchId)?.id||q.branches[0].id;
 const targetKey=target?params.get('target'):'draft:'+branchId;
 const other=comparing&&(reference&&recordKey!==targetKey?recordKey:comparisonReference(q,targetKey));
 return {branchId,key:other||(reference?recordKey:defaultRecordKey(q,branchId)),target:targetKey,comparing:!!other};
}
