import {test} from 'node:test'
import assert from 'node:assert/strict'
import {HeaderErrorEpisodes} from './headerErrorEpisodes'

const timeout='the wallet service took too long to respond. tap will retry automatically.'
test('alternating successful polls and timeouts do not repeatedly reopen the same warning',()=>{
  const episodes=new HeaderErrorEpisodes()
  assert.deepEqual(episodes.next('wallet-a',[timeout],0),[timeout])
  assert.deepEqual(episodes.next('wallet-a',[timeout],1000),[])
  assert.deepEqual(episodes.next('wallet-a',[],2000),[])
  assert.deepEqual(episodes.next('wallet-a',[timeout],18000),[])
  assert.deepEqual(episodes.next('wallet-a',[],19000),[])
  assert.deepEqual(episodes.next('wallet-a',[timeout],48000),[],'each recurrence restarts the recovery window')
})
test('a later timeout is reported after thirty seconds of stable recovery',()=>{
  const episodes=new HeaderErrorEpisodes()
  episodes.next('wallet',[timeout],0);episodes.next('wallet',[],1000)
  assert.deepEqual(episodes.next('wallet',[],20000),[])
  assert.deepEqual(episodes.next('wallet',[timeout],31000),[timeout])
})
test('different actionable errors and a changed wallet still show immediately',()=>{
  const episodes=new HeaderErrorEpisodes(),rejection='transaction rejected'
  episodes.next('wallet-a',[timeout],0)
  assert.deepEqual(episodes.next('wallet-a',[timeout,rejection],1000),[rejection])
  episodes.next('wallet-a',[timeout],2000)
  assert.deepEqual(episodes.next('wallet-a',[timeout,rejection],3000),[rejection])
  assert.deepEqual(episodes.next('wallet-b',[timeout],4000),[timeout])
})
