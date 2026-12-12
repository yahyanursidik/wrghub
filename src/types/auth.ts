export type UserRole =
  | 'SUPER_ADMIN'
  | 'CHAIRMAN'
  | 'SECRETARY'
  | 'TREASURER'
  | 'RESIDENT_ADMIN'
  | 'SECURITY'
  | 'MAINTENANCE'
  | 'HOUSE_OWNER'
  | 'HOUSEHOLD_HEAD'
  | 'RESIDENT'
  | 'AUDITOR'
  | 'VIEWER';

export interface UserSession {
  id: string;
  username: string;
  fullName: string;
  name?: string;
  email: string;
  role: UserRole;
  avatarUrl: string;
  propertyCode?: string;
  propertyId?: string;
}
