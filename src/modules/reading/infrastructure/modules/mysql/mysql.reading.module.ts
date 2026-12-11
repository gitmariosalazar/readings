import { Get, Module } from '@nestjs/common';
import { ReadingController } from '../../controllers/readings.controller';
import { CreateReadingUseCase } from '../../../application/usecases/commands/CreateReadingUseCase';
import { UpdateReadingUseCase } from '../../../application/usecases/commands/UpdateReadingUseCase';
import { UpdateSpecialReadingUseCase } from '../../../application/usecases/commands/UpdateSpecialReadingUseCase';
import { FindReadingUseCase } from '../../../application/usecases/queries/FindReadingUseCase';
import { FindBasicReadingUseCase } from '../../../application/usecases/queries/FindBasicReadingUseCase';
import { ReadingReportController } from '../../controllers/reading-report.controller';
import { ReadingImagesController } from '../../controllers/reading-images.controller';
import { GetConnectionLastReadingsReportUseCase } from '../../../application/usecases/reports/GetConnectionLastReadingsReportUseCase';
import { GetDailyReadingsReportUseCase } from '../../../application/usecases/reports/GetDailyReadingsReportUseCase';
import { GetYearlyReadingsReportUseCase } from '../../../application/usecases/reports/GetYearlyReadingsReportUseCase';
import { GetDashboardMetricsUseCase } from '../../../application/usecases/dashboard/GetDashboardMetricsUseCase';
import { GetGlobalStatsReportUseCase } from '../../../application/usecases/reports/GetGlobalStatsReportUseCase';
import { GetDailyStatsReportUseCase } from '../../../application/usecases/reports/GetDailyStatsReportUseCase';
import { GetSectorStatsReportUseCase } from '../../../application/usecases/reports/GetSectorStatsReportUseCase';
import { GetNoveltyStatsReportUseCase } from '../../../application/usecases/reports/GetNoveltyStatsReportUseCase';
import { GetAdvancedReportReadingsUseCase } from '../../../application/usecases/reports/GetAdvancedReportReadingsUseCase';
import { FindReadingHistoryByCadastralKeyUseCase } from '../../../application/usecases/queries/FindReadingHistoryByCadastralKeyUseCase';
import { GetAllReadingImagesUseCase } from '../../../application/usecases/queries/GetAllReadingImagesUseCase';
import { GetDetailedReadingInfoByCadastralKeyUseCase } from '../../../application/usecases/queries/GetDetailedReadingInfoByCadastralKeyUseCase';
import { GenerateInitialReadingOnMeterChangeUseCase } from '../../../application/use-cases/generate-initial-reading-on-meter-change.usecase';
import { ConnectionEventsKafkaController } from '../../controllers/connection-events-kafka.controller';
import { FindReadingImagesByCadastralKeyUseCase } from '../../../application/usecases/queries/FindReadingImagesByCadastralKeyUseCase';
import { GetTakenReadingEstimatesOrAverageUseCase } from '../../../application/usecases/queries/GetTakenReadingEstimatesOrAverageUseCase';
import { GetPendingReadingsByMonthUseCase } from '../../../application/usecases/queries/GetPendingReadingsByMonthUseCase';
import { GetTakenReadingsByMonthUseCase } from '../../../application/usecases/queries/GetTakenReadingsByMonthUseCase';
import { GetReadingImagesByMonthUseCase } from '../../../application/usecases/queries/GetReadingImagesByMonthUseCase';
import { GetReadingImagesByMonthAndSectorUseCase } from '../../../application/usecases/queries/GetReadingImagesByMonthAndSectorUseCase';
import { ReadingAuditController } from '../../controllers/reading-audit.controller';
import { InitializeMonthlyAuditUseCase } from '../../../application/usecases/audit/InitializeMonthlyAuditUseCase';
import { GetAuditByMonthUseCase } from '../../../application/usecases/audit/GetAuditByMonthUseCase';
import { GetAuditBySectorAndMonthUseCase } from '../../../application/usecases/audit/GetAuditBySectorAndMonthUseCase';
import { CloseAuditSectorUseCase } from '../../../application/usecases/audit/CloseAuditSectorUseCase';
import { GetAuditHistoryBySectorUseCase } from '../../../application/usecases/audit/GetAuditHistoryBySectorUseCase';
import { ObservationReadingMySQLPersistence } from '../../../../observations/infrastructure/repositories/mysql/persistence/mysql.observation-reading.persistence';
import { ReadingPersistenceMySQL } from '../../repositories/mysql/persistence/reading-mysql.persistence';
import { ReadingReportMySQLPersistence } from '../../repositories/mysql/persistence/reading-report-mysql.persistence';
import { ReadingImagesPersistenceMySQL } from '../../repositories/mysql/persistence/reading-images-mysql.persistence';
import { GetReadingByNoveltyUseCase } from '../../../application/usecases/queries/GetReadingByNoveltyUseCase';
import { CalculateReadingValueUseCase } from '../../../application/usecases/queries/CalculateReadingValueUseCase';
import { FindAllNoveltiesUseCase } from '../../../application/usecases/novelties/FindAllNoveltiesUseCase';
import { NoveltyPersistenceMySQL } from '../../repositories/mysql/persistence/novelty.mysql.persistence';
import { PhotoReadingMySQLPersistence } from '../../../../images-readings/infrastructure/repositories/mysql/persistence/mysql.photo-reading.persistence';
import { GetMapGeojsonByDayAndByUserUseCase } from '../../../application/usecases/queries/GetMapGeojsonByDayAndByUserUseCase';
import { GetReadingAdjustmentHistoryByReadingIdUseCase } from '../../../application/usecases/queries/getReadingAdjustmentHistoryByReadingId.use-case';
import { ReadingBillingBreakdownMySQLPersistence } from '../../repositories/mysql/persistence/reading-billing-breakdown-mysql.persistence';
import { RegisterReadingBillingBreakdownUseCase } from '../../../application/usecases/commands/RegisterReadingBillingBreakdownUseCase';
import { ReadingBillingBreakdownRecorder } from '../../../application/services/reading-billing-breakdown-recorder.service';
import { DistributeEmelnorteTrashRateUseCase } from '../../../application/usecases/commands/DistributeEmelnorteTrashRateUseCase';
import { AssignConnectionTrashRateUseCase } from '../../../application/usecases/commands/AssignConnectionTrashRateUseCase';
import { ApplyPaymentAgreementUseCase } from '../../../application/usecases/commands/ApplyPaymentAgreementUseCase';
import { TrashRateMySQLPersistence } from '../../repositories/mysql/persistence/trash-rate-mysql.persistence';
import { PaymentAgreementMySQLPersistence } from '../../repositories/mysql/persistence/payment-agreement-mysql.persistence';
import {
  WaterConceptStrategy,
  SewerageConceptStrategy,
  PercentageConceptStrategy,
  DiscountConceptStrategy,
  DefaultConceptStrategy,
  TrashConceptStrategy,
  ConceptCalculationStrategyResolver,
} from '../../../application/strategies/concepts';
import { CONCEPT_CALCULATION_STRATEGIES } from '../../../application/strategies/concepts/concept-calculation-strategy-resolver.service';
import { GetConnectionReadingDetailHistoryUseCase } from '../../../application/usecases/queries/GetConnectionReadingDetailHistoryUseCase';
import { CONNECTION_READING_DETAIL_REPOSITORY } from '../../../domain/contracts/connection-reading-detail.repository';

@Module({
  controllers: [
    ReadingController,
    ReadingReportController,
    ReadingImagesController,
    ReadingAuditController,
    ConnectionEventsKafkaController,
  ],
  providers: [
    CreateReadingUseCase,
    UpdateReadingUseCase,
    UpdateSpecialReadingUseCase,
    FindReadingUseCase,
    FindBasicReadingUseCase,
    GetConnectionLastReadingsReportUseCase,
    GetDailyReadingsReportUseCase,
    GetYearlyReadingsReportUseCase,
    GetDashboardMetricsUseCase,
    GetGlobalStatsReportUseCase,
    GetDailyStatsReportUseCase,
    GetSectorStatsReportUseCase,
    GetNoveltyStatsReportUseCase,
    GetAdvancedReportReadingsUseCase,
    FindReadingHistoryByCadastralKeyUseCase,
    GetAllReadingImagesUseCase,
    FindReadingImagesByCadastralKeyUseCase,
    GetTakenReadingEstimatesOrAverageUseCase,
    GetPendingReadingsByMonthUseCase,
    GetTakenReadingsByMonthUseCase,
    GetReadingImagesByMonthUseCase,
    GetReadingImagesByMonthAndSectorUseCase,
    GetReadingByNoveltyUseCase,
    // Audit use cases
    InitializeMonthlyAuditUseCase,
    GetAuditByMonthUseCase,
    GetAuditBySectorAndMonthUseCase,
    CloseAuditSectorUseCase,
    GetAuditHistoryBySectorUseCase,
    FindAllNoveltiesUseCase,
    CalculateReadingValueUseCase,
    GetMapGeojsonByDayAndByUserUseCase,
    GetDetailedReadingInfoByCadastralKeyUseCase,
    GenerateInitialReadingOnMeterChangeUseCase,
    GetReadingAdjustmentHistoryByReadingIdUseCase,
    RegisterReadingBillingBreakdownUseCase,
    ReadingBillingBreakdownRecorder,
    DistributeEmelnorteTrashRateUseCase,
    AssignConnectionTrashRateUseCase,
    ApplyPaymentAgreementUseCase,
    WaterConceptStrategy,
    SewerageConceptStrategy,
    PercentageConceptStrategy,
    DiscountConceptStrategy,
    TrashConceptStrategy,
    DefaultConceptStrategy,
    GetConnectionReadingDetailHistoryUseCase,
    {
      provide: CONCEPT_CALCULATION_STRATEGIES,
      useFactory: (
        water: WaterConceptStrategy,
        sewerage: SewerageConceptStrategy,
        trash: TrashConceptStrategy,
        percentage: PercentageConceptStrategy,
        discount: DiscountConceptStrategy,
        def: DefaultConceptStrategy,
      ) => [water, sewerage, trash, percentage, discount, def],
      inject: [
        WaterConceptStrategy,
        SewerageConceptStrategy,
        TrashConceptStrategy,
        PercentageConceptStrategy,
        DiscountConceptStrategy,
        DefaultConceptStrategy,
      ],
    },
    ConceptCalculationStrategyResolver,

    {
      provide: 'ReadingRepository',
      useClass: ReadingPersistenceMySQL,
    },
    {
      provide: CONNECTION_READING_DETAIL_REPOSITORY,
      useExisting: 'ReadingRepository',
    },
    {
      provide: 'TrashRateRepository',
      useClass: TrashRateMySQLPersistence,
    },
    {
      provide: 'PaymentAgreementRepository',
      useClass: PaymentAgreementMySQLPersistence,
    },
    {
      provide: 'ObservationReadingRepository',
      useClass: ObservationReadingMySQLPersistence,
    },
    {
      provide: 'ReadingReportRepository',
      useClass: ReadingReportMySQLPersistence,
    },
    {
      provide: 'ReadingImagesRepository',
      useClass: ReadingImagesPersistenceMySQL,
    },
    {
      provide: 'NoveltyRepository',
      useClass: NoveltyPersistenceMySQL,
    },
    {
      provide: 'ReadingBillingBreakdownRepository',
      useClass: ReadingBillingBreakdownMySQLPersistence,
    },
    {
      provide: 'PhotoReadingRepository',
      useClass: PhotoReadingMySQLPersistence,
    },
  ],
  exports: [],
})
export class ReadingModuleUsingMySQL {}
