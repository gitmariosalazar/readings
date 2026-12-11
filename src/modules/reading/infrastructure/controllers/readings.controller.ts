import { Controller, Get, Post, Put } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { UpdateReadingRequest } from '../../application/dtos/request/update-reading.request';
import { CreateReadingRequest } from '../../application/dtos/request/create-reading.request';
import { CreateReadingUseCase } from '../../application/usecases/commands/CreateReadingUseCase';
import { UpdateReadingUseCase } from '../../application/usecases/commands/UpdateReadingUseCase';
import { UpdateSpecialReadingUseCase } from '../../application/usecases/commands/UpdateSpecialReadingUseCase';
import { FindReadingUseCase } from '../../application/usecases/queries/FindReadingUseCase';
import { FindBasicReadingUseCase } from '../../application/usecases/queries/FindBasicReadingUseCase';
import { FindReadingHistoryByCadastralKeyUseCase } from '../../application/usecases/queries/FindReadingHistoryByCadastralKeyUseCase';
import { GetPendingReadingsByMonthUseCase } from '../../application/usecases/queries/GetPendingReadingsByMonthUseCase';
import { GetTakenReadingsByMonthUseCase } from '../../application/usecases/queries/GetTakenReadingsByMonthUseCase';
import { GetTakenReadingEstimatesOrAverageUseCase } from '../../application/usecases/queries/GetTakenReadingEstimatesOrAverageUseCase';
import { UUID } from 'crypto';
import { GetReadingByNoveltyUseCase } from '../../application/usecases/queries/GetReadingByNoveltyUseCase';
import { FindAllNoveltiesUseCase } from '../../application/usecases/novelties/FindAllNoveltiesUseCase';
import { GetMapGeojsonByDayAndByUserUseCase } from '../../application/usecases/queries/GetMapGeojsonByDayAndByUserUseCase';
import { GetDetailedReadingInfoByCadastralKeyUseCase } from '../../application/usecases/queries/GetDetailedReadingInfoByCadastralKeyUseCase';
import { UpdateSpecialReadingRequest } from '../../application/dtos/request/update-special-reading.request';
import { GetReadingAdjustmentHistoryByReadingIdUseCase } from '../../application/usecases/queries/getReadingAdjustmentHistoryByReadingId.use-case';
import { CalculateReadingValueUseCase } from '../../application/usecases/queries/CalculateReadingValueUseCase';
import { RegisterReadingBillingBreakdownUseCase } from '../../application/usecases/commands/RegisterReadingBillingBreakdownUseCase';
import { RegisterReadingBillingBreakdownRequest } from '../../application/dtos/request/register-reading-billing-breakdown.request';
import { ApplyPaymentAgreementUseCase } from '../../application/usecases/commands/ApplyPaymentAgreementUseCase';
import { ApplyPaymentAgreementRequest } from '../../application/dtos/request/apply-payment-agreement.request';
import {
  DistributeEmelnorteTrashRateUseCase,
  DistributeEmelnorteTrashRateInput,
} from '../../application/usecases/commands/DistributeEmelnorteTrashRateUseCase';
import {
  AssignConnectionTrashRateUseCase,
  AssignConnectionTrashRateInput,
} from '../../application/usecases/commands/AssignConnectionTrashRateUseCase';
import { GetMovilePackConnectionsUseCase } from '../../application/usecases/queries/GetMovilePackConnections';
import { GetConnectionReadingDetailHistoryUseCase } from '../../application/usecases/queries/GetConnectionReadingDetailHistoryUseCase';
import { GetConnectionReadingDetailHistoryRequest } from '../../application/dtos/request/get-connection-reading-detail-history.request';
import { ConnectionReadingDetailResponse } from '../../application/dtos/response/connection-reading-detail.response';

@Controller('Readings')
export class ReadingController {
  constructor(
    private readonly createReadingUseCase: CreateReadingUseCase,
    private readonly updateReadingUseCase: UpdateReadingUseCase,
    private readonly updateSpecialReadingUseCase: UpdateSpecialReadingUseCase,
    private readonly findReadingUseCase: FindReadingUseCase,
    private readonly findBasicReadingUseCase: FindBasicReadingUseCase,
    private readonly findReadingHistoryUseCase: FindReadingHistoryByCadastralKeyUseCase,
    private readonly getPendingReadingsByMonthUseCase: GetPendingReadingsByMonthUseCase,
    private readonly getTakenReadingEstimatesOrAverageUseCase: GetTakenReadingEstimatesOrAverageUseCase,
    private readonly getTakenReadingsByMonthUseCase: GetTakenReadingsByMonthUseCase,
    private readonly getReadingByNoveltyUseCase: GetReadingByNoveltyUseCase,
    private readonly findAllNoveltiesUseCase: FindAllNoveltiesUseCase,
    private readonly getMapGeojsonByDayAndByUserUseCase: GetMapGeojsonByDayAndByUserUseCase,
    private readonly getDetailedReadingInfoByCadastralKeyUseCase: GetDetailedReadingInfoByCadastralKeyUseCase,
    private readonly getReadingAdjustmentHistoryByReadingIdUseCase: GetReadingAdjustmentHistoryByReadingIdUseCase,
    private readonly calculateReadingValueUseCase: CalculateReadingValueUseCase,
    private readonly registerReadingBillingBreakdownUseCase: RegisterReadingBillingBreakdownUseCase,
    private readonly applyPaymentAgreementUseCase: ApplyPaymentAgreementUseCase,
    private readonly distributeEmelnorteTrashRateUseCase: DistributeEmelnorteTrashRateUseCase,
    private readonly assignConnectionTrashRateUseCase: AssignConnectionTrashRateUseCase,
    private readonly getMovilePackConnectionsUseCase: GetMovilePackConnectionsUseCase,
    private readonly getConnectionReadingDetailHistoryUseCase: GetConnectionReadingDetailHistoryUseCase,
  ) {}

  @Get('find-basic-reading/:catastralCode')
  @MessagePattern('reading.find-basic-reading')
  async findBasicReadingByCatastralCode(@Payload() catastralCode: string) {
    return this.findBasicReadingUseCase.execute(catastralCode);
  }

  @Put('update-current-reading/:readingId')
  @MessagePattern('reading.update-current-reading')
  async updateCurrentReading(
    @Payload()
    data: {
      readingId: number;
      readingRequest: UpdateReadingRequest;
      updateUserId: UUID;
    },
  ) {
    return this.updateReadingUseCase.execute(
      data.readingId,
      data.readingRequest,
      data.updateUserId,
    );
  }

  @Put('update-special-reading/:readingId')
  @MessagePattern('reading.update-special-reading')
  async updateSpecialReading(
    @Payload()
    data: {
      readingId: number;
      readingRequest: UpdateSpecialReadingRequest;
      updateUserId: UUID;
    },
  ) {
    return this.updateSpecialReadingUseCase.execute(
      data.readingId,
      data.readingRequest,
      data.updateUserId,
    );
  }

  @Post('create-reading')
  @MessagePattern('reading.create-reading')
  async createReading(
    @Payload() payload: CreateReadingRequest & { creatorUserId: UUID },
  ) {
    const { creatorUserId, ...readingRequest } = payload;
    return this.createReadingUseCase.execute(readingRequest, creatorUserId);
  }

  @Get('find-reading-info/:cadastralKey')
  @MessagePattern('reading.find-reading-info')
  async findReadingInfoByCadastralKey(@Payload() cadastralKey: string) {
    return this.findReadingUseCase.execute(cadastralKey);
  }

  @Get('find-reading-for-updated/:cadastralKey')
  @MessagePattern('reading.find-reading-for-updated')
  async findReadingForUpdatedByCadastralKey(
    @Payload() data: { cadastralKey: string; yearAndMonth?: string },
  ) {
    return this.findReadingUseCase.executeForUpdated(
      data.cadastralKey,
      data.yearAndMonth,
    );
  }

  @Get('find-reading-history/:cadastralKey')
  @MessagePattern('reading.find-reading-history')
  async findReadingHistoryByCadastralKey(
    @Payload()
    data: {
      cadastralKey: string;
      limit: number;
      offset: number;
    },
  ) {
    return this.findReadingHistoryUseCase.execute(
      data.cadastralKey,
      data.limit,
      data.offset,
    );
  }

  @Get('get-pending-readings-by-month')
  @MessagePattern('reading.get-pending-readings-by-month')
  async getPendingReadingsByMonth(
    @Payload()
    data: {
      month: string;
      sector?: number;
      lecturistLocation?: { lat: number; lng: number } | null;
    },
  ) {
    return this.getPendingReadingsByMonthUseCase.execute(
      data.month,
      data.sector,
      data.lecturistLocation,
    );
  }

  @Get('get-taken-reading-estimates-or-average')
  @MessagePattern('reading.get-taken-reading-estimates-or-average')
  async getTakenReadingEstimatesOrAverage(
    @Payload()
    data: {
      month: string;
      sector?: number;
      userId?: string;
      date?: string;
    },
  ) {
    return this.getTakenReadingEstimatesOrAverageUseCase.execute(
      data.month,
      data.sector,
      data.userId,
      data.date,
    );
  }

  @Get('get-taken-readings-by-month')
  @MessagePattern('reading.get-taken-readings-by-month')
  async getTakenReadingsByMonth(
    @Payload()
    data: {
      month: string;
      sector?: number;
      userId?: string;
      date?: string;
      failed?: boolean;
    },
  ) {
    return this.getTakenReadingsByMonthUseCase.execute(
      data.month,
      data.sector,
      data.userId,
      data.date,
      data.failed,
    );
  }

  @Get('get-reading-by-novelty')
  @MessagePattern('reading.get-reading-by-novelty')
  async getReadingByNovelty(
    @Payload()
    data: {
      month: string;
      novelty?: string;
      sector?: number;
      userId?: string;
    },
  ) {
    const { month, novelty, sector, userId } = data;
    return this.getReadingByNoveltyUseCase.execute(
      month,
      novelty,
      sector,
      userId,
    );
  }

  @Get('find-all-novelties')
  @MessagePattern('reading.find-all-novelties')
  async findAllNovelties() {
    return this.findAllNoveltiesUseCase.execute();
  }

  @Get('get-map-geojson-by-day-and-by-user')
  @MessagePattern('reading.get-map-geojson-by-day-and-by-user')
  async getMapGeojsonByDayAndByUser(
    @Payload() data: { date: string; userId?: string },
  ) {
    return this.getMapGeojsonByDayAndByUserUseCase.execute(
      data.date,
      data.userId,
    );
  }

  @Get('get-detailed-reading-info-by-cadastral-key')
  @MessagePattern('reading.get-detailed-reading-info-by-cadastral-key')
  async getDetailedReadingInfoByCadastralKey(
    @Payload() data: { cadastralKey: string; yearAndMonth: string },
  ) {
    return this.getDetailedReadingInfoByCadastralKeyUseCase.execute(
      data.cadastralKey,
      data.yearAndMonth,
    );
  }

  @Get('get-reading-adjustment-history-by-reading-id')
  @MessagePattern('reading.get-reading-adjustment-history-by-reading-id')
  async getReadingAdjustmentHistoryByReadingId(
    @Payload() data: { readingId: number },
  ) {
    return this.getReadingAdjustmentHistoryByReadingIdUseCase.execute(
      data.readingId,
    );
  }

  @Get('calculate-reading-value')
  @MessagePattern('reading.calculate-reading-value')
  async calculateReadingValue(
    @Payload() data: { cadastralKey: string; consumption: number },
  ) {
    console.log(
      `[calculateReadingValue] Parámetros recibidos → cadastralKey: "${data.cadastralKey}", consumption: ${data.consumption}`,
    );
    return this.calculateReadingValueUseCase.executeCalculateReadingValue(
      data.cadastralKey,
      data.consumption,
    );
  }

  @MessagePattern('reading.register-billing-breakdown')
  async registerBillingBreakdown(
    @Payload() data: RegisterReadingBillingBreakdownRequest,
  ) {
    await this.registerReadingBillingBreakdownUseCase.execute(data);
    return { success: true };
  }

  @Post('apply-payment-agreement')
  @MessagePattern('reading.apply-payment-agreement')
  async applyPaymentAgreement(@Payload() data: ApplyPaymentAgreementRequest) {
    return this.applyPaymentAgreementUseCase.execute(data);
  }

  @Post('distribute-emelnorte-trash-rate')
  @MessagePattern('reading.distribute-emelnorte-trash-rate')
  async distributeEmelnorteTrashRate(
    @Payload() data: DistributeEmelnorteTrashRateInput,
  ) {
    return this.distributeEmelnorteTrashRateUseCase.execute(data);
  }

  @Post('assign-connection-trash-rate')
  @MessagePattern('reading.assign-connection-trash-rate')
  async assignConnectionTrashRate(
    @Payload() data: AssignConnectionTrashRateInput,
  ) {
    return this.assignConnectionTrashRateUseCase.execute(data);
  }

  @Post('get-movile-pack-connections-sync-offline-batch')
  @MessagePattern('reading.get-movile-pack-connections-sync-offline-batch')
  async syncOfflineBatch(
    @Payload() filters: { sector?: number; cadastralKeys?: string[] },
  ) {
    return this.getMovilePackConnectionsUseCase.execute(filters);
  }

  @Get('get-connection-reading-detail-history')
  @MessagePattern('reading.get-connection-reading-detail-history')
  async getConnectionReadingDetailHistory(
    @Payload() data: GetConnectionReadingDetailHistoryRequest,
  ): Promise<ConnectionReadingDetailResponse[]> {
    return this.getConnectionReadingDetailHistoryUseCase.execute(data);
  }
}
