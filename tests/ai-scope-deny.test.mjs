import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizeAI} from '../src/ai-access.mjs';

const connection={scopes:['read','manage','command'],user:{username:'ai'},credential:'test'};

test('AI read scope may read ordinary panel state',()=>{
  assert.doesNotThrow(()=>authorizeAI(connection,'GET','/api/docker'));
  assert.doesNotThrow(()=>authorizeAI(connection,'GET','/api/health'));
  assert.doesNotThrow(()=>authorizeAI(connection,'GET','/api/readiness'));
});

test('AI credentials cannot read secret-bearing endpoints even with read scope',()=>{
  for(const path of ['/api/operations/secrets','/api/audit','/api/audit/verify','/api/ai-engine/keys','/api/grafana/settings']){
    assert.throws(()=>authorizeAI(connection,'GET',path),/signed-in person/,path+' must be denied to AI connections');
  }
});

test('documented scoped file tool remains available to AI connections',()=>{
  assert.doesNotThrow(()=>authorizeAI(connection,'GET','/api/operations/file'));
});

test('deny-list still allows AI manage/command where scopes permit',()=>{
  assert.doesNotThrow(()=>authorizeAI(connection,'POST','/api/operations/secrets'));
  assert.throws(()=>authorizeAI(connection,'GET','/api/wireguard'),/signed-in person/);
});

test('AI without command scope cannot run host commands',()=>{
  const read={scopes:['read'],user:{username:'ai'},credential:'t'};
  assert.throws(()=>authorizeAI(read,'POST','/api/ai/command'),/command permission/);
});
