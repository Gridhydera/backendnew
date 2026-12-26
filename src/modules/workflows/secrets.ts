import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {ServiceUnavailableException} from '@nestjs/common';
function key(){const raw=process.env.SETTINGS_ENCRYPTION_KEY;if(!raw||!raw.trim())throw new ServiceUnavailableException('Configure SETTINGS_ENCRYPTION_KEY');if(/^[0-9a-f]{64}$/i.test(raw))return Buffer.from(raw,'hex');return createHash('sha256').update(raw).digest();}
export function encrypt(value:unknown){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);const data=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);return {iv:iv.toString('hex'),tag:cipher.getAuthTag().toString('hex'),ciphertext:data.toString('hex')};}
export function decrypt(value:any){const d=createDecipheriv('aes-256-gcm',key(),Buffer.from(value.iv,'hex'));d.setAuthTag(Buffer.from(value.tag,'hex'));return JSON.parse(Buffer.concat([d.update(Buffer.from(value.ciphertext,'hex')),d.final()]).toString());}
