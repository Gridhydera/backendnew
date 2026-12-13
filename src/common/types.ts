export type Data = Record<string,any>;
export interface Actor {id:string;organizationId:string;employeeId:string|null;roleCode:string;fullName:string;}
export interface RecordRow extends Data {
 id:string;kind:string;version:number;active:boolean;deletedAt:string|null;parentId:string|null;
 ownerId:string|null;code:string|null;createdAt:string;updatedAt:string;createdBy:string;updatedBy:string;
}
export interface Operation {method:string;path:string;fields:string;response:string;access:string;module:string;}
