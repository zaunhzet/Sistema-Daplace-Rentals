import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { CalendarAgendaData } from '../types';
import type { Property } from '../../properties/types';
import type { Reservation } from '../../reservations/types';
import { calendarService, getLocalCalendarDateState } from '../services/calendarService';
import { propertyService } from '../../properties/services/propertyService';
import { reservationService } from '../../reservations/services/reservationService';
import { CalendarAgendaView } from '../components/CalendarAgendaView';
import { ReservationDetailModal } from '../../reservations/components/ReservationDetailModal';
import { ReservationDateEditModal } from '../../reservations/components/ReservationDateEditModal';
import { useAuth } from '../../auth/AuthContext';
import type { UserRole } from '../../auth/types';
import { canAccessPath } from '../../../shared/auth/permissions';

function shiftDate(dateStr: string, daysOffset: number): string {
  const parts = dateStr.split('-');
  const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  dt.setDate(dt.getDate() + daysOffset);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const AgendaPage: React.FC = () => {
  let user: { id?: string; email?: string; rol?: string } | null = null;
  try {
    const auth = useAuth();
    user = auth?.session?.user || null;
  } catch {
    user = null;
  }

  const [properties, setProperties] = useState<Property[]>([]);
  const [selectedDateStr, setSelectedDateStr] = useState<string>(
    () => getLocalCalendarDateState().selectedDate
  );
  const [agendaPropertyId, setAgendaPropertyId] = useState<string>('TODAS');
  const [agendaData, setAgendaData] = useState<CalendarAgendaData | null>(null);
  const [agendaLoading, setAgendaLoading] = useState(true);
  const [agendaError, setAgendaError] = useState<string | null>(null);
  const [loadingReservationId, setLoadingReservationId] = useState<string | null>(null);

  const agendaSeqRef = useRef(0);
  const agendaDetailSeqRef = useRef(0);

  // Modal detail
  const [selectedReservation, setSelectedReservation] = useState<Reservation | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isEditDatesOpen, setIsEditDatesOpen] = useState(false);
  const [notification, setNotification] = useState<string | null>(null);

  const loadProperties = useCallback(async () => {
    try {
      const props = await propertyService.getProperties();
      setProperties(props);
      setAgendaPropertyId((prev) =>
        prev !== 'TODAS' && !props.some((p) => p.id === prev) ? 'TODAS' : prev
      );
    } catch {
      // Manejo silencioso si falla catálogo auxiliar
    }
  }, []);

  const loadAgenda = useCallback(
    async (silent = false) => {
      const seq = ++agendaSeqRef.current;
      if (!silent) {
        setAgendaLoading(true);
      }
      setAgendaError(null);
      try {
        const propFilter = agendaPropertyId === 'TODAS' ? undefined : agendaPropertyId;
        const data = await calendarService.getDailyAgenda(selectedDateStr, propFilter);
        if (seq !== agendaSeqRef.current) return;
        setAgendaData(data);
      } catch (err: unknown) {
        if (seq !== agendaSeqRef.current) return;
        const msg = err instanceof Error ? err.message : 'Error al cargar la agenda diaria.';
        setAgendaError(msg);
      } finally {
        if (seq === agendaSeqRef.current) {
          setAgendaLoading(false);
        }
      }
    },
    [selectedDateStr, agendaPropertyId]
  );

  useEffect(() => {
    void loadProperties();
  }, [loadProperties]);

  useEffect(() => {
    agendaDetailSeqRef.current += 1;
    setLoadingReservationId(null);

    let active = true;
    const seq = ++agendaSeqRef.current;
    setAgendaLoading(true);
    setAgendaError(null);

    const propFilter = agendaPropertyId === 'TODAS' ? undefined : agendaPropertyId;
    calendarService
      .getDailyAgenda(selectedDateStr, propFilter)
      .then((data) => {
        if (!active || seq !== agendaSeqRef.current) return;
        setAgendaData(data);
      })
      .catch((err: unknown) => {
        if (!active || seq !== agendaSeqRef.current) return;
        const msg = err instanceof Error ? err.message : 'Error al cargar la agenda diaria.';
        setAgendaError(msg);
      })
      .finally(() => {
        if (active && seq === agendaSeqRef.current) {
          setAgendaLoading(false);
        }
      });

    return () => {
      active = false;
      agendaDetailSeqRef.current += 1;
    };
  }, [selectedDateStr, agendaPropertyId]);

  useEffect(() => {
    const handleFocus = () => {
      if (document.visibilityState !== 'hidden') {
        void loadAgenda(true);
      }
    };

    window.addEventListener('focus', handleFocus);

    const interval = setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void loadAgenda(true);
      }
    }, 45000);

    return () => {
      window.removeEventListener('focus', handleFocus);
      clearInterval(interval);
    };
  }, [loadAgenda]);

  const handlePrevDay = () => {
    setSelectedDateStr((prev) => shiftDate(prev, -1));
  };

  const handleNextDay = () => {
    setSelectedDateStr((prev) => shiftDate(prev, 1));
  };

  const handleGoToday = () => {
    setSelectedDateStr(getLocalCalendarDateState().selectedDate);
  };

  const handleAgendaDateChange = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    setSelectedDateStr(value);
  };

  const handleSelectAgendaReservation = async (reservaId: string) => {
    const seq = ++agendaDetailSeqRef.current;
    setLoadingReservationId(reservaId);
    try {
      const res = await reservationService.getReservationById(reservaId);
      if (seq !== agendaDetailSeqRef.current) return;
      if (!res) {
        setNotification('Error: No se encontró el detalle de la reserva seleccionada.');
        setTimeout(() => setNotification(null), 5000);
        return;
      }
      setSelectedReservation(res);
      setIsDetailOpen(true);
    } catch (err: unknown) {
      if (seq !== agendaDetailSeqRef.current) return;
      const msg = err instanceof Error ? err.message : 'No se pudo cargar el detalle de la reserva.';
      setNotification(`Error: ${msg}`);
      setTimeout(() => setNotification(null), 5000);
    } finally {
      if (seq === agendaDetailSeqRef.current) {
        setLoadingReservationId(null);
      }
    }
  };

  const handleConfirmReservation = async (id: string) => {
    try {
      const confirmed = await reservationService.confirmReservation(id);
      setSelectedReservation(confirmed);
      setNotification(`Reserva ${confirmed.id} confirmada exitosamente.`);
      setTimeout(() => setNotification(null), 4000);
      await loadAgenda(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al confirmar la reserva.';
      setNotification(`Error: ${msg}`);
      setTimeout(() => setNotification(null), 6000);
      try {
        await loadAgenda(true);
      } catch {
        // Preservar el error original
      }
      throw err;
    }
  };

  const handleCancelReservation = async (id: string, motivo: string) => {
    try {
      const cancelled = await reservationService.cancelReservation(id, motivo);
      setSelectedReservation(cancelled);
      setNotification(`Reserva ${cancelled.id} cancelada. Disponibilidad liberada.`);
      setTimeout(() => setNotification(null), 4000);
      await loadAgenda(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al cancelar la reserva.';
      setNotification(`Error: ${msg}`);
      setTimeout(() => setNotification(null), 6000);
      try {
        await loadAgenda(true);
      } catch {
        // Preservar el error original
      }
      throw err;
    }
  };

  const inspectedProperty =
    agendaPropertyId === 'TODAS'
      ? undefined
      : properties.find((p) => p.id === agendaPropertyId);

  return (
    <div className="w-full space-y-4">
      {/* Header & Property Filter */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-stone-900">
            Agenda diaria
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
            Llegadas, salidas, estadías en curso, mantenimiento abierto e inspecciones de salida por fecha.
          </p>
        </div>

        <div className="w-full sm:w-64">
          <label htmlFor="agenda-property-select" className="sr-only">
            Filtrar por propiedad
          </label>
          <select
            id="agenda-property-select"
            value={agendaPropertyId}
            onChange={(e) => setAgendaPropertyId(e.target.value)}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs sm:text-sm font-medium text-stone-900 focus:border-[#183b32] focus:outline-hidden shadow-2xs cursor-pointer"
          >
            <option value="TODAS">Todas las propiedades</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre} {p.estadoOperativo !== 'OPERATIVA' ? `(${p.estadoOperativo})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {notification && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-emerald-900 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle size={16} className="shrink-0 text-emerald-700" aria-hidden="true" />
            <span>{notification}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="text-xs font-bold text-emerald-800 hover:text-emerald-950 cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      )}

      {inspectedProperty &&
        (!inspectedProperty.activa || inspectedProperty.estadoOperativo !== 'OPERATIVA') && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex items-center gap-2.5">
            <AlertCircle size={18} className="shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <span className="font-bold">Aviso de condición operativa: </span>
              <span className="text-amber-900">
                Inmueble <strong>{inspectedProperty.estadoOperativo}</strong>{' '}
                {!inspectedProperty.activa ? '(Desactivado)' : ''}.
              </span>
            </div>
          </div>
        )}

      {/* Date Navigator */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200/90 bg-white p-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-stone-200 bg-stone-50/50 p-0.5 shadow-2xs">
            <button
              type="button"
              onClick={handlePrevDay}
              aria-label="Día anterior"
              title="Día anterior"
              className="grid size-8 place-items-center rounded-md text-stone-600 hover:bg-white hover:text-stone-900 transition-colors cursor-pointer"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleGoToday}
              className="px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-white rounded-md transition-colors cursor-pointer"
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={handleNextDay}
              aria-label="Día siguiente"
              title="Día siguiente"
              className="grid size-8 place-items-center rounded-md text-stone-600 hover:bg-white hover:text-stone-900 transition-colors cursor-pointer"
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-2 pl-1">
            <CalendarIcon size={16} className="text-[#5E6C5B]" aria-hidden="true" />
            <span className="text-base sm:text-lg font-bold tracking-tight text-stone-900">
              Agenda: {selectedDateStr}
            </span>
            <input
              type="date"
              aria-label="Seleccionar fecha de agenda"
              value={selectedDateStr}
              onChange={(e) => handleAgendaDateChange(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-900 focus:border-[#183b32] focus:outline-hidden cursor-pointer"
            />
          </div>
        </div>
      </div>

      <CalendarAgendaView
        fecha={selectedDateStr}
        data={agendaData}
        loading={agendaLoading}
        error={agendaError}
        loadingReservationId={loadingReservationId}
        canInspectCheckout={canAccessPath(user?.rol as UserRole | undefined, '/mantenimiento')}
        onRetry={() => void loadAgenda(false)}
        onSelectReservationId={(reservaId) => void handleSelectAgendaReservation(reservaId)}
      />

      <ReservationDetailModal
        reservation={selectedReservation}
        isOpen={isDetailOpen}
        onClose={() => {
          setIsDetailOpen(false);
          setSelectedReservation(null);
        }}
        onConfirm={handleConfirmReservation}
        onCancel={handleCancelReservation}
        onOpenEditDates={(r) => {
          setSelectedReservation(r);
          setIsEditDatesOpen(true);
        }}
      />

      <ReservationDateEditModal
        reservation={selectedReservation}
        isOpen={isEditDatesOpen}
        onClose={() => setIsEditDatesOpen(false)}
        onSubmit={async (id, dto) => {
          const updated = await reservationService.updateReservationDates(id, dto);
          setSelectedReservation(updated);
          setNotification('Fechas actualizadas correctamente.');
          setTimeout(() => setNotification(null), 4000);
          await loadAgenda(true);
        }}
      />
    </div>
  );
};
