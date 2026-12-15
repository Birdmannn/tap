export type WalletPaymentKind='invoice'|'keysend'|'onchain'
export interface WalletPaymentInput {owner:string;source:string;kind:WalletPaymentKind;destination:string;amount?:string;maxFee:string}
export interface WalletPaymentIntent {protocol:'tap.wallet.payment.v1';network:'testnet';origin:string;owner:string;source:string;kind:WalletPaymentKind;destination:string;amount:string;maxFee:string;nonce:string;expiresAt:number;withdrawal?:{id:string;address:string;amount:string;transactionHash:string;networkFeePaidBy:'tap'}}
export interface WalletTransfer {id:string;source:string;amount:string;hash:string|null;fee:string|null;status:string;transactionHash?:string;withdrawal?:boolean;failureReason?:string}
export interface WalletReceiveInfo {source:string;publicKey:string;onchainAddress:string|null;canSend:boolean;canInvoice:boolean;keysend:boolean;help:string;autoFunding?:{enabled:boolean;status:string;message:string;attemptId?:string;etaSeconds?:number}}
export interface WalletReceiveInvoice {id:string;source:string;amount:string;invoice:string;status:string}
