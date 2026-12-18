import {writeFile,mkdir,access} from 'node:fs/promises'
import {KeyPair,SignatureAlgorithm,biscuit} from '@biscuit-auth/biscuit-wasm'
import {rules} from './auth.mjs'

const directory=process.argv[2],output=process.argv[3]
if(!directory||!output)throw new Error('Specify a private issuer directory and private output JSON path.')
try{await access(`${directory}/access.json`);throw new Error('Access is already configured; preserve the current credential or explicitly rotate it.')}catch(error){if(error.code!=='ENOENT')throw error}
process.umask(0o077)
await mkdir(directory,{recursive:true,mode:0o700})
const root=new KeyPair(SignatureAlgorithm.Ed25519),key=root.getPrivateKey(),publicKey=root.getPublicKey()
const nodePublicKey='0x02265053420f695549d18e331fcddee7ff74c37a2e592e758867756e4047bedf83'
const expires=new Date(Date.now()+30*86400_000)
const builder=biscuit`
  read("node");
  read("channels");
  read("invoices");
  write("invoices");
  read("payments");
  write("payments");
  check if node(${nodePublicKey});
  check if time($time), $time < ${expires};
`
const token=builder.build(key)
try{
  await writeFile(`${directory}/issuer-private.key`,key.toString()+'\n',{flag:'wx',mode:0o600})
  await writeFile(`${directory}/access.json`,JSON.stringify({publicKey:publicKey.toString(),nodePublicKey,enabledCredentials:[token.getRevocationIdentifiers()[0]]},null,2)+'\n',{flag:'wx',mode:0o600})
  await writeFile(output,JSON.stringify({network:'testnet',nodePublicKey,rpcUrl:'https://api.thetaprotocol.xyz/fiber/recipient',authentication:{type:'Bearer',token:token.toBase64()},expiresAt:expires.toISOString(),allowedMethods:Object.keys(rules),usage:'Use from your project backend. This connection shares the node balance with its owner; it does not create a separate account. Node administration is unavailable.',exampleRequest:{jsonrpc:'2.0',id:1,method:'node_info',params:[]}},null,2)+'\n',{flag:'wx',mode:0o600})
  console.log(JSON.stringify({created:true,expiresAt:expires.toISOString(),output,tokenPrinted:false}))
}finally{token.free();key.free();publicKey.free();root.free()}
