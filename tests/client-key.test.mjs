import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveClientKey} from '../src/server.mjs';

test('resolveClientKey returns peer for non-loopback addresses',()=>{
  assert.equal(resolveClientKey('192.168.1.10',{}),'192.168.1.10');
  assert.equal(resolveClientKey('2001:db8::1',{}),'2001:db8::1');
  assert.equal(resolveClientKey('10.0.0.5',{}),'10.0.0.5');
});

test('resolveClientKey prefers CF-Connecting-IP for loopback peer',()=>{
  const headers={'cf-connecting-ip':'203.0.113.42'};
  assert.equal(resolveClientKey('127.0.0.1',headers),'203.0.113.42');
  assert.equal(resolveClientKey('::1',headers),'203.0.113.42');
  assert.equal(resolveClientKey('::ffff:127.0.0.1',headers),'203.0.113.42');
});

test('resolveClientKey falls back to last X-Forwarded-For when CF absent',()=>{
  const headers={'x-forwarded-for':'198.51.100.10, 192.0.2.5'};
  assert.equal(resolveClientKey('127.0.0.1',headers),'192.0.2.5');
  assert.equal(resolveClientKey('127.0.0.1',{'x-forwarded-for':'10.0.0.1'}),'10.0.0.1');
});

test('resolveClientKey returns loopback when headers absent or malformed',()=>{
  assert.equal(resolveClientKey('127.0.0.1',{}),'127.0.0.1');
  assert.equal(resolveClientKey('127.0.0.1',{'cf-connecting-ip':''}),'127.0.0.1');
  assert.equal(resolveClientKey('127.0.0.1',{'x-forwarded-for':'not-an-ip'}),'127.0.0.1');
  assert.equal(resolveClientKey('127.0.0.1',{'cf-connecting-ip':'too-long-'.repeat(10)}),'127.0.0.1');
});

test('resolveClientKey sanitizes header values',()=>{
  const h={'cf-connecting-ip':' 203.0.113.42 '};
  assert.equal(resolveClientKey('127.0.0.1',h),'203.0.113.42');
  const h2={'x-forwarded-for':' 198.51.100.10 , 192.0.2.5 '};
  assert.equal(resolveClientKey('127.0.0.1',h2),'192.0.2.5');
});