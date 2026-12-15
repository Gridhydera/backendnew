import type {NextFunction,Request,Response} from 'express';

export function preventPublicApiCaching(_request:Request,response:Response,next:NextFunction){
 response.setHeader('Cache-Control','private, no-store');
 next();
}
