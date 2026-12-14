import {test} from 'node:test'
import assert from 'node:assert/strict'
import {FiberClient} from './fiber.ts'

test('outbound liquidity uses native Fiber 0.10.1 ChannelReady states and excludes unusable balances',async()=>{
  const ready={state:{state_name:'ChannelReady'},enabled:true,local_balance:'0x1f4',offered_tlc_balance:'0x64'}
  const channels=[ready,
    {...ready,state:{state_name:'AwaitingChannelReady'}},
    {...ready,enabled:false},
    {...ready,funding_udt_type_script:{code_hash:`0x${'11'.repeat(32)}`}},
    {...ready,is_one_way:true,is_acceptor:true},
    {...ready,local_balance:'0x1'},
  ]
  const fiber=new FiberClient('http://127.0.0.1:8227',undefined,async(_url,options)=>{
    const request=JSON.parse(options!.body as string)
    assert.equal(request.method,'list_channels')
    return new Response(JSON.stringify({jsonrpc:'2.0',id:request.id,result:{channels}}),{status:200})
  })
  assert.equal(await fiber.outboundCKB(),400n)
})
