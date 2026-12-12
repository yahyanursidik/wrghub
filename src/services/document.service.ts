import { query } from '../db/operational-query';
import { proofLink } from '../lib/billing-data';

export interface DocumentRecord {
  id: string; title: string; category: string; fileUrl: string;
  fileSize: string | null; visibility: string; date: string;
}

type DocumentRow = {
  id: string; title: string; category: string; file_url: string;
  file_size: string | null; visibility: string; created_at: string | Date | null;
};
export type ResidentDocument = Pick<DocumentRecord,'id'|'title'|'category'|'fileSize'|'fileUrl'>;

const documentFields = 'SELECT id,title,category,file_url,file_size,visibility,created_at FROM documents';

export async function getDocuments(): Promise<DocumentRecord[]> {
  const rows = await query<DocumentRow>(documentFields+' ORDER BY created_at DESC,id');
  return rows.map(row=>({
    id:row.id,title:row.title,category:row.category,fileUrl:row.file_url,fileSize:row.file_size,
    visibility:row.visibility,date:row.created_at?new Date(row.created_at).toLocaleDateString('id-ID'):'-',
  }));
}

export async function getResidentDocuments(propertyId:string,includeResident:boolean):Promise<ResidentDocument[]> {
  const rows = await query<DocumentRow>(documentFields+`
    WHERE community_id=(SELECT community_id FROM properties WHERE id=? AND is_active=true)
      AND (visibility='PUBLIC' OR (visibility='RESIDENT' AND ?))
    ORDER BY created_at DESC,id
  `, [propertyId,includeResident]);
  return rows.flatMap(row=>{
    const fileUrl=proofLink(row.file_url);
    return fileUrl?[{id:row.id,title:row.title,category:row.category,fileSize:row.file_size,fileUrl}]:[];
  });
}
