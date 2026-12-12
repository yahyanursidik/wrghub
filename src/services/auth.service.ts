import { neonSql } from '../db/neon';
import { type UserRole, type UserSession } from '../types/auth';
import { client } from '../db';
import { credentialVersion, verifyPassword } from '../lib/passwords';
import { getLocalCredentialHash } from './local-credentials.service';

export async function authenticateUser(identifier: string, password: string): Promise<{ success: boolean; user?: UserSession; credentialVersion?: string; error?: string }> {
  const cleanId=identifier.trim().toLowerCase();
  const norm=cleanId.replace(/[\s_-]/g,'');
  const alternate=norm.startsWith('kva')?'kava'+norm.slice(3):norm;
  const digits=/^[\d+().\s-]+$/.test(cleanId)?cleanId.replace(/\D/g,''):'';
  const phoneSuffix=digits.length>=10?'%'+digits.slice(-10):null;
  const invalid={success:false,error:'Username, nomor rumah, atau kata sandi tidak sesuai.'};
  if(!cleanId) return invalid;
  try {
    const candidates=process.env.DATABASE_URL
      ? await neonSql`SELECT u.id,u.username,u.email,u.full_name,u.role,u.avatar_url,u.password_hash,u.property_id,
        coalesce(p.code,u.property_code) AS property_code,
        CASE WHEN lower(u.username)=${cleanId} THEN 0 WHEN lower(u.email)=${cleanId} THEN 1 ELSE 2 END AS rank
        FROM users u LEFT JOIN properties p ON p.id=u.property_id
        WHERE u.is_active=true AND (
          lower(u.username)=${cleanId} OR lower(u.email)=${cleanId} OR lower(coalesce(p.code,u.property_code,''))=${cleanId}
          OR regexp_replace(lower(coalesce(p.code,u.property_code,'')), '[ _-]', '', 'g') IN (${norm},${alternate})
          OR regexp_replace(lower(u.username), '[ _-]', '', 'g') IN (${norm},${alternate})
          OR EXISTS (SELECT 1 FROM persons person WHERE person.id=u.person_id AND person.is_active=true
            AND regexp_replace(person.phone,'[^0-9]','','g') LIKE ${phoneSuffix})
        ) ORDER BY rank,u.id LIMIT 13`
      : (await client.execute({
        sql:`SELECT u.*,p.id AS property_id,p.code AS property_code,
          CASE WHEN lower(u.username)=? THEN 0 WHEN lower(u.email)=? THEN 1 ELSE 2 END AS rank FROM users u
          LEFT JOIN properties p ON p.id=(SELECT a.property_id FROM user_property_access a WHERE a.user_id=u.id AND a.ended_at IS NULL ORDER BY a.started_at DESC,a.id LIMIT 1)
          WHERE u.is_active=true AND (lower(u.username)=? OR lower(u.email)=? OR lower(p.code)=?
            OR replace(replace(replace(lower(p.code),' ',''),'-',''),'_','') IN (?,?))
          ORDER BY rank,u.id LIMIT 13`,
        args:[cleanId,cleanId,cleanId,cleanId,cleanId,norm,alternate],
      })).rows;
    if(!candidates.length) return invalid;
    const firstRank=Number(candidates[0].rank);
    const matching=candidates.filter(row=>Number(row.rank)===firstRank);
    if(matching.length>12) return invalid;
    let chosen:{row:typeof candidates[number];hash:string}|undefined;
    for(const row of matching) {
      const stored=process.env.DATABASE_URL ? row.password_hash?.toString()
        : (await getLocalCredentialHash(String(row.id))) || row.password_hash?.toString();
      if(stored && verifyPassword(password,stored)) {
        if(chosen) return {...invalid,error:'Nomor rumah cocok dengan beberapa akun. Masuk dengan username masing-masing.'};
        chosen={row,hash:stored};
      }
    }
    if(!chosen) return invalid;
    const {row,hash}=chosen;
    return {success:true,credentialVersion:credentialVersion(hash),user:{
      id:String(row.id),username:String(row.username),fullName:String(row.full_name),email:String(row.email),role:row.role as UserRole,
      avatarUrl:row.avatar_url?.toString() || '',propertyId:row.property_id?.toString(),propertyCode:row.property_code?.toString(),
    }};
  } catch {
    return {success:false,error:'Layanan masuk belum bisa dihubungi. Coba lagi.'};
  }
}
