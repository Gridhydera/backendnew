import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
@ApiTags("Priority, pricing and follow-up rules")
@Controller('api/v1')
export class PriorityPricingAndFollowUpRulesController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService){}
 @ApiOperation({"summary":"/api/v1/priority-rules/recalculate","description":"leadTypeId, leadIds[], asOfDate | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiResponse({"status":200,"description":"Recalculation job"})
 @ApiBody({"schema":{"type":"object","description":"leadTypeId, leadIds[], asOfDate","properties":{"leadTypeId":{"type":"string"},"leadIds":{"type":"array","items":{"type":"string"}},"asOfDate":{"type":"string"}},"required":[],"additionalProperties":false}})
 @Post("priority-rules/recalculate")
 @HttpCode(200)
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"POST","path":"/api/v1/priority-rules/recalculate","fields":"leadTypeId, leadIds[], asOfDate","response":"Recalculation job","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/price-bases/effective","description":"Query: asOfDate* | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiResponse({"status":200,"description":"Price record effective on date"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("price-bases/effective")
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"GET","path":"/api/v1/price-bases/effective","fields":"Query: asOfDate*","response":"Price record effective on date","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/follow-up-rules","description":"Query: stageId, asOfDate | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiResponse({"status":200,"description":"Cadence rules"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("follow-up-rules")
 async operation2(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"GET","path":"/api/v1/follow-up-rules","fields":"Query: stageId, asOfDate","response":"Cadence rules","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/priority-rules","description":"Query: leadTypeId, asOfDate | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiResponse({"status":200,"description":"Effective score rules"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("priority-rules")
 async operation3(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"GET","path":"/api/v1/priority-rules","fields":"Query: leadTypeId, asOfDate","response":"Effective score rules","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/priority-rules","description":"ScoreRule | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiResponse({"status":200,"description":"Versioned score rules"})
 @ApiBody({"schema":{"type":"object","description":"ScoreRule","properties":{"leadTypeId":{"type":"string"},"effectiveFrom":{"type":"string"},"effectiveUntil":{"type":"string"},"highThreshold":{"type":"string"},"mediumThreshold":{"type":"string"},"rules":{"type":"array","items":{"type":"object"}},"retailMarginZeroPoint":{"type":"string"},"retailMarginFullPoint":{"type":"string"},"notes":{"type":"string"}},"required":["leadTypeId","effectiveFrom","highThreshold","mediumThreshold","rules"],"additionalProperties":false}})
 @Post("priority-rules")
 @HttpCode(200)
 async operation4(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"POST","path":"/api/v1/priority-rules","fields":"ScoreRule","response":"Versioned score rules","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/price-bases","description":"Query: PageQuery, fromDate, toDate | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiResponse({"status":200,"description":"Price history"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("price-bases")
 async operation5(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"GET","path":"/api/v1/price-bases","fields":"Query: PageQuery, fromDate, toDate","response":"Price history","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/price-bases","description":"PriceBasis | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiResponse({"status":200,"description":"Versioned price basis"})
 @ApiBody({"schema":{"type":"object","description":"PriceBasis","properties":{"effectiveFrom":{"type":"string"},"effectiveUntil":{"type":"string"},"priceMonth":{"type":"string"},"lpgPricePerKg":{"type":"string"},"internalNetOffPerKg":{"type":"string"},"liquidTransportPerUnit":{"type":"string"},"maintenancePercent":{"type":"string"},"standardBoqFunded":{"type":"string"},"fuelPrices":{"type":"array","items":{"type":"object"}},"cylinderPrices":{"type":"array","items":{"type":"object"}},"reason":{"type":"string"}},"required":["effectiveFrom","priceMonth","lpgPricePerKg","internalNetOffPerKg","reason"],"additionalProperties":false}})
 @Post("price-bases")
 @HttpCode(200)
 async operation6(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"POST","path":"/api/v1/price-bases","fields":"PriceBasis","response":"Versioned price basis","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/price-bases/{id}/recalculate","description":"leadIds[], scope | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Recalculation job"})
 @ApiBody({"schema":{"type":"object","description":"leadIds[], scope","properties":{"leadIds":{"type":"array","items":{"type":"string"}},"scope":{"type":"string"}},"required":[],"additionalProperties":false}})
 @Post("price-bases/:id/recalculate")
 @HttpCode(200)
 async operation7(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"POST","path":"/api/v1/price-bases/{id}/recalculate","fields":"leadIds[], scope","response":"Recalculation job","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/follow-up-rules/{stageId}","description":"intervalDays*, effectiveFrom*, unassignedFallbackRoleId, version | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiParam({"name":"stageId","required":true})
 @ApiResponse({"status":200,"description":"Stage cadence"})
 @ApiBody({"schema":{"type":"object","description":"intervalDays*, effectiveFrom*, unassignedFallbackRoleId, version","properties":{"intervalDays":{"type":"string"},"effectiveFrom":{"type":"string"},"unassignedFallbackRoleId":{"type":"string"},"version":{"type":"integer"}},"required":["intervalDays","effectiveFrom"],"additionalProperties":false}})
 @Put("follow-up-rules/:stageId")
 async operation8(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"PUT","path":"/api/v1/follow-up-rules/{stageId}","fields":"intervalDays*, effectiveFrom*, unassignedFallbackRoleId, version","response":"Stage cadence","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/priority-rules/{id}","description":"Editable ScoreRule + version* | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Rule version/update history"})
 @ApiBody({"schema":{"type":"object","description":"Editable ScoreRule + version*","properties":{"leadTypeId":{"type":"string"},"effectiveFrom":{"type":"string"},"effectiveUntil":{"type":"string"},"highThreshold":{"type":"string"},"mediumThreshold":{"type":"string"},"rules":{"type":"array","items":{"type":"object"}},"retailMarginZeroPoint":{"type":"string"},"retailMarginFullPoint":{"type":"string"},"notes":{"type":"string"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("priority-rules/:id")
 async operation9(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"PATCH","path":"/api/v1/priority-rules/{id}","fields":"Editable ScoreRule + version*","response":"Rule version/update history","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/price-bases/{id}","description":"Path: id | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Price record and permitted private fields"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("price-bases/:id")
 async operation10(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"GET","path":"/api/v1/price-bases/{id}","fields":"Path: id","response":"Price record and permitted private fields","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
 @ApiOperation({"summary":"/api/v1/price-bases/{id}","description":"PriceBasis editable fields + version* | Read by field permission; writes Admin; internal net-off/margins Admin only"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Amended record with audit history"})
 @ApiBody({"schema":{"type":"object","description":"PriceBasis editable fields + version*","properties":{"effectiveFrom":{"type":"string"},"effectiveUntil":{"type":"string"},"priceMonth":{"type":"string"},"lpgPricePerKg":{"type":"string"},"internalNetOffPerKg":{"type":"string"},"liquidTransportPerUnit":{"type":"string"},"maintenancePercent":{"type":"string"},"standardBoqFunded":{"type":"string"},"fuelPrices":{"type":"array","items":{"type":"object"}},"cylinderPrices":{"type":"array","items":{"type":"object"}},"reason":{"type":"string"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("price-bases/:id")
 async operation11(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Priority, pricing and follow-up rules","method":"PATCH","path":"/api/v1/price-bases/{id}","fields":"PriceBasis editable fields + version*","response":"Amended record with audit history","access":"Read by field permission; writes Admin; internal net-off/margins Admin only"},req,res);}
}
@Module({controllers:[PriorityPricingAndFollowUpRulesController]})
export class PriorityPricingAndFollowUpRulesModule {}
