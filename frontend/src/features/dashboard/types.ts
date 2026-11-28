export type SupportedCurrency = 'PEN' | 'USD';

export interface CurrencySummaryBucket {
  monto: string;
  cantidad: number;
}

export type MultiCurrencyTotals = Record<SupportedCurrency, CurrencySummaryBucket>;

export interface DashboardDailyPaymentPoint {
  fecha: string; // 'YYYY-MM-DD'
  dia: number;
  conciliados: Record<SupportedCurrency, string>;
  pendientes: Record<SupportedCurrency, string>;
  cantidadConciliados: number;
  cantidadPendientes: number;
}

export interface DashboardPendingReservation {
  id: string;
  codigo?: string;
  propiedadId: string;
  propiedadNombre: string;
  huespedNombre: string;
  ingreso: string;
  salida: string;
  montoAcordado: string;
  moneda: string;
  venceEn: string | null;
}

export interface DashboardPendingPayment {
  id: string;
  reservaId: string;
  reservaCodigo?: string;
  propiedadNombre: string;
  huespedNombre: string;
  fechaPago: string;
  concepto: string;
  metodoPago: string;
  importe: string;
  moneda: string;
  referencia: string;
}

export interface DashboardPendingOrder {
  id: string;
  propiedadId: string;
  propiedadNombre: string;
  titulo: string;
  tipo: string;
  prioridad: 'BAJA' | 'MEDIA' | 'ALTA' | 'URGENTE';
  estado: 'PENDIENTE' | 'EN_PROGRESO';
  creadoEn: string;
}

export interface DashboardData {
  contexto: {
    fecha: string;
    mes: number;
    anio: number;
  };
  operativoHoy: {
    fecha: string;
    propiedadesOperativas: number;
    propiedadesEnMantenimiento: number;
    reservasEnCurso: {
      total: number;
      confirmadas: number;
      solicitadas: number;
    };
    llegadasHoy: {
      total: number;
      confirmadas: number;
      solicitadas: number;
    };
    salidasHoy: {
      total: number;
      confirmadas: number;
      solicitadas: number;
      completadas: number;
    };
    solicitudesPendientes: number;
    ordenesAbiertas: {
      total: number;
      pendientes: number;
      enProgreso: number;
    };
  };
  resumenFinanciero: {
    periodo: {
      mes: number;
      anio: number;
    };
    pagosConciliados: MultiCurrencyTotals;
    pagosPendientes: MultiCurrencyTotals;
    gastos: {
      registrados: MultiCurrencyTotals;
      aprobados: MultiCurrencyTotals;
      anulados: MultiCurrencyTotals;
    };
    garantiasEnCustodia: {
      esFondoSeparadoDeIngresos: boolean;
    } & MultiCurrencyTotals;
  };
  graficos: {
    evolucionDiariaPagos: DashboardDailyPaymentPoint[];
    distribucionReservas: {
      criterioTemporal: string;
      total: number;
      estados: {
        SOLICITADA: number;
        CONFIRMADA: number;
        COMPLETADA: number;
        CANCELADA: number;
        EXPIRADA: number;
      };
    };
  };
  pendientesAtencion: {
    limitePorLista: number;
    reservasSolicitadas: DashboardPendingReservation[];
    pagosPorConciliar: DashboardPendingPayment[];
    ordenesMantenimientoAbiertas: DashboardPendingOrder[];
  };
}

export interface DashboardQueryParams {
  fecha?: string;
  mes?: number;
  anio?: number;
}
