'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type * as LeafletNS from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  AlertTriangle,
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  Search,
  Target,
} from 'lucide-react'

const DEFAULT_CENTER: [number, number] = [16.0544, 108.2022] // Da Nang
const DEFAULT_ZOOM = 13
const FOCUSED_ZOOM = 17

interface NominatimItem {
  place_id: number
  display_name: string
  lat: string
  lon: string
}

export interface SiteLocationMapPickerProps {
  latitude: string
  longitude: string
  radiusMeters: string
  onCoordinatesChange: (latitude: string, longitude: string, label?: string) => void
}

function roundCoord(value: number): string {
  return (Math.round(value * 1_000_000) / 1_000_000).toFixed(6)
}

function parseFiniteCoord(raw: string, min: number, max: number): number | null {
  if (!raw || !raw.trim()) return null
  const num = Number(raw.trim())
  if (!Number.isFinite(num) || num < min || num > max) return null
  return num
}

/**
 * Parse raw coordinate pairs ("16.0321, 108.2215") or Google Maps URLs
 * ("...@16.0321,108.2215,17z", "...?q=16.0321,108.2215", "...!3d16.0321!4d108.2215").
 */
export function parseDirectLocationQuery(
  rawInput: string
): { lat: number; lng: number; label: string } | null {
  const text = rawInput.trim()
  if (!text) return null

  const tryPair = (latStr: string, lngStr: string, label: string) => {
    const lat = Number(latStr)
    const lng = Number(lngStr)
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      return { lat, lng, label }
    }
    return null
  }

  // 1. Google Maps exact pin format: !3d<lat>!4d<lng>
  const bangMatch = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(text)
  if (bangMatch) {
    const parsed = tryPair(bangMatch[1], bangMatch[2], 'Tọa độ trích xuất từ liên kết Google Maps')
    if (parsed) return parsed
  }

  // 2. Google Maps query param: ?q=lat,lng or &ll=lat,lng
  const queryMatch = /[?&](?:q|ll|center)=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(text)
  if (queryMatch) {
    const parsed = tryPair(queryMatch[1], queryMatch[2], 'Tọa độ trích xuất từ liên kết bản đồ')
    if (parsed) return parsed
  }

  // 3. Google Maps viewport format: @lat,lng
  const atMatch = /@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(text)
  if (atMatch) {
    const parsed = tryPair(atMatch[1], atMatch[2], 'Tọa độ tâm bản đồ trích xuất từ liên kết')
    if (parsed) return parsed
  }

  // 4. Direct coordinate pair: "16.0321, 108.2215" or "16.0321 108.2215" or "16.0321;108.2215"
  const pairMatch = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/.exec(text)
  if (pairMatch) {
    const parsed = tryPair(pairMatch[1], pairMatch[2], 'Tọa độ nhập trực tiếp')
    if (parsed) return parsed
  }

  return null
}

function createPinIcon(L: typeof LeafletNS): LeafletNS.DivIcon {
  return L.divIcon({
    className: 'bahau-site-pin-icon',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:30px;height:38px;filter:drop-shadow(0 2px 4px rgba(15,23,42,0.45));">
      <svg xmlns="http://www.w3.org/2000/svg" width="30" height="38" viewBox="0 0 30 38" fill="none">
        <path d="M15 1C7.268 1 1 7.268 1 15C1 24.75 15 37 15 37C15 37 29 24.75 29 15C29 7.268 22.732 1 15 1Z" fill="#1e3a8a" stroke="#ffffff" stroke-width="2"/>
        <circle cx="15" cy="14.5" r="5" fill="#ffffff"/>
      </svg>
    </div>`,
    iconSize: [30, 38],
    iconAnchor: [15, 38],
  })
}

export function SiteLocationMapPicker({
  latitude,
  longitude,
  radiusMeters,
  onCoordinatesChange,
}: SiteLocationMapPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const leafletRef = useRef<typeof LeafletNS | null>(null)
  const mapRef = useRef<LeafletNS.Map | null>(null)
  const markerRef = useRef<LeafletNS.Marker | null>(null)
  const circleRef = useRef<LeafletNS.Circle | null>(null)
  const onChangeRef = useRef(onCoordinatesChange)
  const internalUpdateRef = useRef(false)
  const searchAbortRef = useRef<AbortController | null>(null)
  const tileErrorCountRef = useRef(0)

  const [mapReady, setMapReady] = useState(false)
  const [tileOfflineWarning, setTileOfflineWarning] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchResults, setSearchResults] = useState<NominatimItem[]>([])
  const [searchError, setSearchError] = useState<string | null>(null)
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null)
  const [locatingGps, setLocatingGps] = useState(false)
  const [gpsStatus, setGpsStatus] = useState<{
    type: 'info' | 'warning' | 'error'
    text: string
  } | null>(null)

  onChangeRef.current = onCoordinatesChange

  const parsedLat = useMemo(() => parseFiniteCoord(latitude, -90, 90), [latitude])
  const parsedLng = useMemo(() => parseFiniteCoord(longitude, -180, 180), [longitude])
  const validRadius = useMemo(() => {
    const n = Number(radiusMeters)
    if (!Number.isFinite(n) || n < 10) return 150
    return Math.min(50000, Math.round(n))
  }, [radiusMeters])

  const hasValidCoords = parsedLat !== null && parsedLng !== null

  const applyMarkerAndCircle = useCallback(
    (lat: number, lng: number, radius: number, recenterMode: 'none' | 'pan' | 'fit') => {
      const L = leafletRef.current
      const map = mapRef.current
      if (!L || !map) return

      if (!markerRef.current) {
        const marker = L.marker([lat, lng], {
          draggable: true,
          icon: createPinIcon(L),
          title: 'Kéo ghim để tinh chỉnh tâm cơ sở',
        }).addTo(map)

        marker.on('dragend', () => {
          const pos = marker.getLatLng()
          internalUpdateRef.current = true
          if (circleRef.current) {
            circleRef.current.setLatLng(pos)
          }
          setSelectedLabel('Đã tinh chỉnh bằng thao tác kéo ghim trên bản đồ')
          setGpsStatus(null)
          onChangeRef.current(roundCoord(pos.lat), roundCoord(pos.lng))
        })

        markerRef.current = marker
      } else {
        markerRef.current.setLatLng([lat, lng])
      }

      if (!circleRef.current) {
        circleRef.current = L.circle([lat, lng], {
          radius,
          color: '#1d4ed8',
          weight: 2,
          fillColor: '#3b82f6',
          fillOpacity: 0.16,
        }).addTo(map)
      } else {
        circleRef.current.setLatLng([lat, lng])
        circleRef.current.setRadius(radius)
      }

      if (recenterMode === 'fit') {
        const bounds = circleRef.current.getBounds()
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [36, 36], maxZoom: FOCUSED_ZOOM })
        } else {
          map.setView([lat, lng], FOCUSED_ZOOM)
        }
      } else if (recenterMode === 'pan') {
        const nextZoom = Math.max(map.getZoom(), 16)
        map.setView([lat, lng], nextZoom)
      }
    },
    []
  )

  // Mount Leaflet imperatively on client only (SSR + React 19 Strict Mode safe)
  useEffect(() => {
    let cancelled = false
    let resizeObserver: ResizeObserver | null = null
    let invalidateTimer: ReturnType<typeof setTimeout> | null = null

    async function initMap() {
      const container = containerRef.current
      if (!container) return

      const leafletMod = await import('leaflet')
      if (cancelled || !containerRef.current) return

      const L = ((leafletMod as { default?: typeof LeafletNS }).default ??
        leafletMod) as typeof LeafletNS
      leafletRef.current = L

      // Guard against stale container state across hot-reload / Strict Mode
      const hostEl = containerRef.current as HTMLDivElement & { _leaflet_id?: number }
      if (hostEl._leaflet_id) {
        delete hostEl._leaflet_id
      }

      const initialCenter: [number, number] =
        parsedLat !== null && parsedLng !== null ? [parsedLat, parsedLng] : DEFAULT_CENTER
      const initialZoom = parsedLat !== null && parsedLng !== null ? FOCUSED_ZOOM : DEFAULT_ZOOM

      const map = L.map(containerRef.current, {
        center: initialCenter,
        zoom: initialZoom,
        zoomControl: true,
        attributionControl: true,
      })

      const tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      })

      tileLayer.on('tileerror', () => {
        tileErrorCountRef.current += 1
        if (tileErrorCountRef.current >= 3) {
          setTileOfflineWarning(true)
        }
      })

      tileLayer.on('tileload', () => {
        if (tileErrorCountRef.current > 0) {
          tileErrorCountRef.current = 0
          setTileOfflineWarning(false)
        }
      })

      tileLayer.addTo(map)

      map.on('click', (ev: LeafletNS.LeafletMouseEvent) => {
        const { lat, lng } = ev.latlng
        internalUpdateRef.current = true
        setSelectedLabel('Đã chọn bằng thao tác click trên bản đồ')
        setGpsStatus(null)
        setSearchResults([])
        onChangeRef.current(roundCoord(lat), roundCoord(lng))
      })

      mapRef.current = map
      setMapReady(true)

      if (parsedLat !== null && parsedLng !== null) {
        applyMarkerAndCircle(parsedLat, parsedLng, validRadius, 'fit')
      }

      // Ensure tiles render completely inside modal animation/scroll layout
      invalidateTimer = setTimeout(() => {
        map.invalidateSize()
      }, 150)

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          map.invalidateSize()
        })
        resizeObserver.observe(containerRef.current)
      }
    }

    initMap()

    return () => {
      cancelled = true
      if (invalidateTimer) clearTimeout(invalidateTimer)
      if (resizeObserver) resizeObserver.disconnect()
      if (searchAbortRef.current) searchAbortRef.current.abort()
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
      markerRef.current = null
      circleRef.current = null
      leafletRef.current = null
      setMapReady(false)
    }
    // Mount once per modal lifecycle; subsequent coordinate/radius updates are handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Sync external lat/lng/radius edits onto map marker + circle
  useEffect(() => {
    if (!mapReady) return
    if (parsedLat !== null && parsedLng !== null) {
      const wasInternal = internalUpdateRef.current
      internalUpdateRef.current = false
      applyMarkerAndCircle(parsedLat, parsedLng, validRadius, wasInternal ? 'none' : 'pan')
    } else {
      if (markerRef.current && mapRef.current) {
        mapRef.current.removeLayer(markerRef.current)
        markerRef.current = null
      }
      if (circleRef.current && mapRef.current) {
        mapRef.current.removeLayer(circleRef.current)
        circleRef.current = null
      }
    }
  }, [mapReady, parsedLat, parsedLng, validRadius, applyMarkerAndCircle])

  const handleFitRadius = () => {
    if (parsedLat !== null && parsedLng !== null) {
      applyMarkerAndCircle(parsedLat, parsedLng, validRadius, 'fit')
    }
  }

  const handleAddressSearch = async () => {
    const query = searchQuery.trim()
    setSearchError(null)
    setSearchResults([])

    if (!query) {
      setSearchError('Nhập địa chỉ (VD: 566 Núi Thành, Đà Nẵng), tọa độ hoặc dán link Google Maps.')
      return
    }

    // Fast path: direct coordinates or Google Maps URL (works offline, zero API call)
    const direct = parseDirectLocationQuery(query)
    if (direct) {
      const latStr = roundCoord(direct.lat)
      const lngStr = roundCoord(direct.lng)
      setSelectedLabel(direct.label)
      setGpsStatus(null)
      onChangeRef.current(latStr, lngStr, direct.label)
      applyMarkerAndCircle(direct.lat, direct.lng, validRadius, 'fit')
      return
    }

    if (searchAbortRef.current) {
      searchAbortRef.current.abort()
    }
    const controller = new AbortController()
    searchAbortRef.current = controller
    const timeoutId = setTimeout(() => controller.abort(), 10_000)

    setSearching(true)
    try {
      const queryNominatim = async (countryCodes?: string): Promise<NominatimItem[]> => {
        const params = new URLSearchParams({
          format: 'jsonv2',
          limit: '5',
          addressdetails: '1',
          'accept-language': 'vi',
          q: query,
        })
        if (countryCodes) {
          params.set('countrycodes', countryCodes)
        }
        const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        })
        if (!res.ok) {
          throw new Error(`HTTP_${res.status}`)
        }
        const data = (await res.json()) as unknown
        return Array.isArray(data) ? (data as NominatimItem[]) : []
      }

      let items = await queryNominatim('vn')
      if (items.length === 0) {
        items = await queryNominatim()
      }

      if (items.length === 0) {
        setSearchError(
          'Không tìm thấy địa chỉ phù hợp. Hãy thử rút gọn tên đường/quận, hoặc dán tọa độ / link Google Maps.'
        )
      } else {
        setSearchResults(items)
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setSearchError('Hết thời gian tìm địa chỉ. Bạn có thể dán tọa độ/link Google Maps hoặc click trực tiếp lên bản đồ.')
      } else {
        setSearchError(
          'Không thể kết nối dịch vụ tìm địa chỉ OpenStreetMap. Bạn vẫn có thể dán tọa độ/link Google Maps, dùng GPS hiện tại hoặc click lên bản đồ.'
        )
      }
    } finally {
      clearTimeout(timeoutId)
      setSearching(false)
    }
  }

  const handleSelectSearchResult = (item: NominatimItem) => {
    const lat = Number(item.lat)
    const lng = Number(item.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return

    const latStr = roundCoord(lat)
    const lngStr = roundCoord(lng)
    setSelectedLabel(item.display_name)
    setSearchResults([])
    setSearchError(null)
    setGpsStatus(null)
    onChangeRef.current(latStr, lngStr, item.display_name)
    applyMarkerAndCircle(lat, lng, validRadius, 'fit')
  }

  const handleUseCurrentGps = () => {
    setGpsStatus(null)
    setSearchError(null)

    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus({
        type: 'error',
        text: 'Trình duyệt không hỗ trợ Geolocation API. Hãy chọn vị trí trên bản đồ hoặc nhập tọa độ thủ công.',
      })
      return
    }

    if (!window.isSecureContext) {
      setGpsStatus({
        type: 'error',
        text: 'Lấy GPS trình duyệt yêu cầu kết nối HTTPS (hoặc localhost). Hãy chọn vị trí trên bản đồ hoặc dán link Google Maps.',
      })
      return
    }

    setLocatingGps(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocatingGps(false)
        const { latitude: lat, longitude: lng, accuracy } = position.coords
        const latStr = roundCoord(lat)
        const lngStr = roundCoord(lng)
        const accRounded = Number.isFinite(accuracy) ? Math.round(accuracy) : null

        setSelectedLabel(
          accRounded !== null
            ? `Vị trí GPS thiết bị hiện tại (sai số ước tính ±${accRounded}m)`
            : 'Vị trí GPS thiết bị hiện tại'
        )
        onChangeRef.current(latStr, lngStr)
        applyMarkerAndCircle(lat, lng, validRadius, 'fit')

        if (accRounded !== null && accRounded > 50) {
          setGpsStatus({
            type: 'warning',
            text: `Đã lấy tọa độ thiết bị với sai số ±${accRounded}m (máy tính/Wi-Fi trong nhà thường lệch). Nên kéo ghim trên bản đồ về đúng tâm khuôn viên.`,
          })
        } else {
          setGpsStatus({
            type: 'info',
            text:
              accRounded !== null
                ? `Đã điền tọa độ GPS hiện tại (độ chính xác ±${accRounded}m).`
                : 'Đã điền tọa độ GPS hiện tại.',
          })
        }
      },
      (err) => {
        setLocatingGps(false)
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus({
            type: 'error',
            text: 'Trình duyệt đã chặn quyền truy cập vị trí. Hãy cấp quyền hoặc click trực tiếp lên bản đồ.',
          })
        } else if (err.code === err.TIMEOUT) {
          setGpsStatus({
            type: 'error',
            text: 'Hết thời gian chờ tín hiệu GPS (15 giây). Hãy thử lại hoặc chọn trực tiếp trên bản đồ.',
          })
        } else {
          setGpsStatus({
            type: 'error',
            text: 'Không xác định được vị trí thiết bị hiện tại. Hãy chọn trực tiếp trên bản đồ hoặc dán link Google Maps.',
          })
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15_000,
        maximumAge: 0,
      }
    )
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
          <MapPin size={14} className="text-blue-800" />
          <span>Chọn Địa Chỉ &amp; Phạm Vi Khuôn Viên Trên Bản Đồ</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleUseCurrentGps}
            disabled={locatingGps}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100 transition disabled:opacity-60"
          >
            {locatingGps ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Navigation size={12} />
            )}
            <span>{locatingGps ? 'Đang lấy GPS...' : 'Lấy vị trí hiện tại'}</span>
          </button>

          {hasValidCoords && (
            <button
              type="button"
              onClick={handleFitRadius}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 transition"
            >
              <Target size={12} />
              <span>Canh vòng {validRadius}m</span>
            </button>
          )}
        </div>
      </div>

      {/* Address / Google Maps URL / Coordinates Search */}
      <div className="relative">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search
              size={13}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  handleAddressSearch()
                }
              }}
              placeholder="Tìm địa chỉ (VD: 566 Núi Thành, Đà Nẵng) hoặc dán link Google Maps / tọa độ..."
              aria-label="Tìm kiếm địa chỉ hoặc dán tọa độ Google Maps"
              className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={handleAddressSearch}
            disabled={searching}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 transition disabled:opacity-60 shrink-0"
          >
            {searching ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
            <span>Tìm</span>
          </button>
        </div>

        {/* Search Results Dropdown */}
        {searchResults.length > 0 && (
          <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
            {searchResults.map((item) => (
              <button
                key={item.place_id}
                type="button"
                onClick={() => handleSelectSearchResult(item)}
                className="w-full px-3 py-2 text-left hover:bg-blue-50 transition flex items-start justify-between gap-2"
              >
                <span className="text-xs text-slate-800 leading-snug">{item.display_name}</span>
                <span className="font-mono text-[10px] text-slate-500 whitespace-nowrap shrink-0">
                  {Number(item.lat).toFixed(4)}, {Number(item.lon).toFixed(4)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {searchError && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-1.5">
          <AlertTriangle size={13} className="shrink-0 mt-0.5 text-amber-700" />
          <span>{searchError}</span>
        </div>
      )}

      {gpsStatus && (
        <div
          className={`rounded-lg border px-3 py-2 text-[11px] flex items-start gap-1.5 ${
            gpsStatus.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : gpsStatus.type === 'warning'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {gpsStatus.type === 'info' ? (
            <Crosshair size={13} className="shrink-0 mt-0.5 text-emerald-700" />
          ) : (
            <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          )}
          <span>{gpsStatus.text}</span>
        </div>
      )}

      {/* Interactive Leaflet Map (isolated stacking context z-0 so it never overlaps modal UI) */}
      <div className="relative z-0 overflow-hidden rounded-lg border border-slate-300 bg-slate-100">
        <div ref={containerRef} className="h-64 w-full" aria-label="Bản đồ chọn vị trí cơ sở chấm công" />

        {!mapReady && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-100/80 text-xs text-slate-500 gap-2">
            <Loader2 size={14} className="animate-spin" />
            <span>Đang tải bản đồ OpenStreetMap...</span>
          </div>
        )}

        {tileOfflineWarning && (
          <div className="absolute bottom-2 left-2 right-2 z-[500] rounded-lg border border-amber-300 bg-amber-50/95 px-2.5 py-1.5 text-[11px] text-amber-900 shadow-sm">
            Không tải được lớp ảnh bản đồ OpenStreetMap (mạng bị chặn/offline). Bạn vẫn có thể dán tọa độ/link Google Maps hoặc nhập Vĩ độ/Kinh độ bên dưới.
          </div>
        )}
      </div>

      {/* Status Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className="truncate max-w-full sm:max-w-[70%]">
          {selectedLabel
            ? selectedLabel
            : hasValidCoords
              ? 'Click lên bản đồ hoặc kéo ghim màu xanh để đổi tâm cơ sở. Vòng tròn xanh thể hiện bán kính cho phép.'
              : 'Chưa chọn tâm cơ sở — hãy tìm địa chỉ, bấm "Lấy vị trí hiện tại", hoặc click trực tiếp lên bản đồ.'}
        </span>

        {hasValidCoords && (
          <a
            href={`https://www.google.com/maps?q=${parsedLat},${parsedLng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-blue-800 hover:underline shrink-0"
          >
            <span>Kiểm tra trên Google Maps</span>
            <ExternalLink size={11} />
          </a>
        )}
      </div>
    </div>
  )
}
