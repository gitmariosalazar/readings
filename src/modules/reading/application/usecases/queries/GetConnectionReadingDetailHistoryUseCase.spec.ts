import { RpcException } from '@nestjs/microservices';
import { statusCode } from '../../../../../settings/environments/status-code';
import { IConnectionReadingDetailRepository } from '../../../domain/contracts/connection-reading-detail.repository';
import { ConnectionReadingDetail } from '../../../domain/schemas/response/reading-history';
import { ConnectionReadingDetailMapper } from '../../../infrastructure/adapters/ConnectionReadingDetailMapper';
import { ConnectionReadingDetailSqlResult } from '../../../infrastructure/interfaces/sql/reading.sql.history-result';
import { GetConnectionReadingDetailHistoryUseCase } from './GetConnectionReadingDetailHistoryUseCase';

describe('GetConnectionReadingDetailHistoryUseCase', () => {
  let useCase: GetConnectionReadingDetailHistoryUseCase;
  let mockRepository: jest.Mocked<IConnectionReadingDetailRepository>;

  const sampleDomainDetail: ConnectionReadingDetail = {
    readingId: 10542,
    connectionId: '14-293',
    address: 'Av. Principal y Calle 2',
    readingCode: 'LEC-202606-14293',
    cardId: '1002345678',
    clientName: 'MARÍA GÓMEZ',
    meterNumber: 'MED-998877',
    readingYear: 2026,
    readingMonthName: 'JUNIO',
    readingMonth: '2026-06',
    readingDate: '2026-06-15T00:00:00.000Z',
    readingTime: '10:15:30',
    previousReading: 120,
    currentReading: 138,
    consumption: 18,
    observation: 'NORMAL',
    readingValue: 14.75,
    locationReading: { lat: 0.3303998, lng: -78.2187507 },
    createdBy: {
      userId: '550e8400-e29b-41d4-a716-446655440000',
      username: 'jdoe',
      fullName: 'Juan Pérez',
    },
    updatedBy: [
      {
        userId: '660e8400-e29b-41d4-a716-446655440001',
        username: 'admin',
        fullName: 'Ana Torres',
        updatedAt: '2026-06-16T09:00:00.000Z',
      },
    ],
    photos: [
      {
        photoId: 42,
        url: '/images/readings/14-293-2026-06.jpg',
        description: 'Medidor',
        createdAt: '2026-06-15T10:15:00.000Z',
      },
    ],
    observations: [
      {
        observationId: 7,
        title: 'Medidor empañado',
        description: 'Visor con condensación',
        createdAt: '2026-06-15T10:16:00.000Z',
      },
    ],
    conceptDetails: [],
  };

  beforeEach(() => {
    mockRepository = {
      findReadingDetailByCadastralKey: jest.fn(),
    };
    useCase = new GetConnectionReadingDetailHistoryUseCase(mockRepository);
  });

  it('should trim inputs, query repository with validated range, and return mapped responses', async () => {
    mockRepository.findReadingDetailByCadastralKey.mockResolvedValue([
      sampleDomainDetail,
    ]);

    const result = await useCase.execute({
      cadastralKey: '  14-293  ',
      dateRange: { fromMonth: ' 2026-01 ', toMonth: '2026-06 ' },
    });

    expect(mockRepository.findReadingDetailByCadastralKey).toHaveBeenCalledWith(
      '14-293',
      expect.objectContaining({ fromMonth: '2026-01', toMonth: '2026-06' }),
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual(sampleDomainDetail);
  });

  it('should throw BAD_REQUEST RpcException when cadastralKey is blank', async () => {
    await expect(
      useCase.execute({
        cadastralKey: '   ',
        dateRange: { fromMonth: '2026-01', toMonth: '2026-06' },
      }),
    ).rejects.toMatchObject({
      error: {
        statusCode: statusCode.BAD_REQUEST,
        message: 'Cadastral key is required',
      },
    });
    expect(
      mockRepository.findReadingDetailByCadastralKey,
    ).not.toHaveBeenCalled();
  });

  it('should throw BAD_REQUEST RpcException when month format is invalid', async () => {
    await expect(
      useCase.execute({
        cadastralKey: '14-293',
        dateRange: { fromMonth: '2026-13', toMonth: '2026-06' },
      }),
    ).rejects.toBeInstanceOf(RpcException);

    await expect(
      useCase.execute({
        cadastralKey: '14-293',
        dateRange: { fromMonth: '2026-13', toMonth: '2026-06' },
      }),
    ).rejects.toMatchObject({
      error: {
        statusCode: statusCode.BAD_REQUEST,
      },
    });
  });

  it('should throw BAD_REQUEST RpcException when fromMonth is greater than toMonth', async () => {
    await expect(
      useCase.execute({
        cadastralKey: '14-293',
        dateRange: { fromMonth: '2026-09', toMonth: '2026-06' },
      }),
    ).rejects.toMatchObject({
      error: {
        statusCode: statusCode.BAD_REQUEST,
        message: 'fromMonth (2026-09) cannot be greater than toMonth (2026-06)',
      },
    });
  });

  it('should throw NOT_FOUND RpcException when repository returns no results', async () => {
    mockRepository.findReadingDetailByCadastralKey.mockResolvedValue([]);

    await expect(
      useCase.execute({
        cadastralKey: '14-293',
        dateRange: { fromMonth: '2026-01', toMonth: '2026-06' },
      }),
    ).rejects.toMatchObject({
      error: {
        statusCode: statusCode.NOT_FOUND,
      },
    });
  });
});

describe('ConnectionReadingDetailMapper', () => {
  it('should preserve UUID user_id as string and map address and numeric values safely', () => {
    const sqlRow: ConnectionReadingDetailSqlResult = {
      reading_id: '10542',
      connection_id: '14-293',
      address: 'Av. Principal y Calle 2',
      reading_code: 'LEC-202606-14293',
      card_id: '1002345678',
      client_name: 'MARÍA GÓMEZ',
      meter_number: 'MED-998877',
      reading_year: '2026',
      reading_month_name: 'JUNIO',
      reading_month: '2026-06',
      reading_date: '2026-06-15T00:00:00.000Z',
      reading_time: '10:15:30',
      previous_reading: '120',
      current_reading: '138',
      consumption: '18',
      observation: 'NORMAL',
      reading_value: '14.75',
      location_reading: { lat: '0.3303998', lng: '-78.2187507' },
      created_by: {
        user_id: '550e8400-e29b-41d4-a716-446655440000',
        username: 'jdoe',
        full_name: 'Juan Pérez',
      },
      updated_by: [
        {
          user_id: '660e8400-e29b-41d4-a716-446655440001',
          username: 'admin',
          full_name: 'Ana Torres',
          updated_at: '2026-06-16T09:00:00.000Z',
        },
      ],
      photos: [
        {
          photo_id: '42',
          url: '/images/readings/14-293-2026-06.jpg',
          description: null,
          created_at: null,
        },
      ],
      observations: [],
      concept_details: [],
    };

    const mapped = ConnectionReadingDetailMapper.toDomain(sqlRow);

    expect(mapped.readingId).toBe(10542);
    expect(mapped.address).toBe('Av. Principal y Calle 2');
    expect(mapped.createdBy?.userId).toBe(
      '550e8400-e29b-41d4-a716-446655440000',
    );
    expect(mapped.updatedBy[0].userId).toBe(
      '660e8400-e29b-41d4-a716-446655440001',
    );
    expect(mapped.locationReading).toEqual({
      lat: 0.3303998,
      lng: -78.2187507,
    });
    expect(mapped.photos[0].photoId).toBe(42);
  });
});
