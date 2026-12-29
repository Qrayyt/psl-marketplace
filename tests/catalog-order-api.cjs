// Run after building backend. Exercise the controller with an isolated transaction stub.
const assert = require('node:assert/strict');
const db = require.resolve('../backend/dist/config/db');
const redis = require.resolve('../backend/dist/config/redis');
const writes = [], audits = [], dropped = [];
const products = ['a','b','c'].map((id,i)=>({id,catalogPosition:i+1}));
const tx = {
  product: {
    findMany: async query => {
      assert.deepEqual(query.where,{isActive:true});
      assert.deepEqual(query.orderBy[0],{catalogPosition:'asc'});
      return products;
    },
    update: async args => writes.push(args)
  },
  auditLog:{create: async args=>audits.push(args)}
};
const prisma = {...tx, $transaction: async (run,opts) => {
  assert.equal(opts.isolationLevel,'Serializable');
  return run(tx);
}};
require.cache[db] = {exports:{prisma}};
require.cache[redis] = {exports:{redis:{del:async key=>dropped.push(key)}}};
const { saveOrder,readOrder } = require('../backend/dist/controllers/admin/catalog-order.controller');
async function call(fn,body){
  const res = {status(code){this.code=code;return this;},json(data){this.response=data;}};
  await fn({body,user:{id:'admin'}},res,error=>{res.code=error.statusCode;});
  return res;
}
(async()=>{
  const previous = (await call(readOrder)).response.data.map(p=>p.id);
  for (const ordered of [['a','a','c'],['a','b'],['a','b','hidden'],['a','b','c','c']]) {
    assert.equal((await call(saveOrder,{previous,ordered})).code,422);
  }
  assert.equal((await call(saveOrder,{previous:['b','a','c'],ordered:previous})).code,409);
  assert.deepEqual([writes,audits,dropped],[[],[],[]]);
  const ordered=['b','a','c'];
  assert.equal((await call(saveOrder,{previous,ordered})).code,200);
  assert.deepEqual(writes,[
    {where:{id:'a'},data:{catalogPosition:2}},
    {where:{id:'b'},data:{catalogPosition:1}},
  ]);
  assert.deepEqual(audits[0].data.details,{previous,ordered});
  assert.equal(dropped.length,1);
  console.log('PASS order validation, stale list rejection, updates, audit and cache invalidation');
})().catch(err=>{console.error(err);process.exitCode=1;});
