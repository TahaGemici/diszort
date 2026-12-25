// WASAPI: aygıt listesi ve bildirimleri, çalma, kayıt (mikrofon; bir hoparlörde çalanlar; Diszort dışındaki
// bütün uygulamaların sesi). Akışlar paylaşımlı kiptedir, 48 kHz float istenir: aygıtın kendi biçimine
// Windows çevirir. COM çok iş parçacıklı dairede (MTA): Go'nun hangi iş parçacığından çağırdığı fark etmez.

#define COBJMACROS
#define INITGUID
#include "wasapi.h"

#include <objbase.h>
#include <objidl.h>
#include <mmreg.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <functiondiscoverykeys_devpkey.h>

#ifndef AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
#define AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM 0x80000000
#endif
#ifndef AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY
#define AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY 0x08000000
#endif
#define CEVIR (AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY)

#define BIRAK(x)                                 \
	do {                                         \
		if (x) IUnknown_Release((IUnknown *)(x)); \
		(x) = NULL;                              \
	} while (0)

static IMMDeviceEnumerator *sayac;

// Sistem kitaplığındaki işlev: kitaplık yalnızca Windows'un klasöründen yüklenir (program çoğu zaman
// İndirilenler'den çalışır; oraya bırakılmış aynı adlı bir DLL yüklenmemeli).
static void *sistemden(const wchar_t *kitaplik, const char *islev) {
	HMODULE m = LoadLibraryExW(kitaplik, NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
	return m ? (void *)GetProcAddress(m, islev) : NULL;
}

// ------------------------------------------------------------------ bildirimler

// Varsayılan aygıt değişti, aygıt takıldı ya da çıkarıldı: olay işaretlenir, Go tarafı bekler.
static HANDLE degisti;
static LONG degisen;

static void bildir(LONG ne) {
	InterlockedOr(&degisen, ne);
	SetEvent(degisti);
}

static HRESULT STDMETHODCALLTYPE b_sorgu(IMMNotificationClient *b, REFIID kim, void **cikti) {
	if (IsEqualIID(kim, &IID_IUnknown) || IsEqualIID(kim, &IID_IMMNotificationClient)) {
		*cikti = b;
		return S_OK;
	}
	*cikti = NULL;
	return E_NOINTERFACE;
}
static ULONG STDMETHODCALLTYPE b_ekle(IMMNotificationClient *b) { return 2; } // program boyunca yaşar
static ULONG STDMETHODCALLTYPE b_birak(IMMNotificationClient *b) { return 1; }
static HRESULT STDMETHODCALLTYPE b_durum(IMMNotificationClient *b, LPCWSTR k, DWORD d) {
	bildir(DZ_AYGIT_DEGISTI);
	return S_OK;
}
static HRESULT STDMETHODCALLTYPE b_takildi(IMMNotificationClient *b, LPCWSTR k) {
	bildir(DZ_AYGIT_DEGISTI);
	return S_OK;
}
static HRESULT STDMETHODCALLTYPE b_cikti(IMMNotificationClient *b, LPCWSTR k) {
	bildir(DZ_AYGIT_DEGISTI);
	return S_OK;
}
static HRESULT STDMETHODCALLTYPE b_varsayilan(IMMNotificationClient *b, EDataFlow yon, ERole rol, LPCWSTR k) {
	if (rol == eConsole) bildir(yon == eRender ? DZ_CIKIS_DEGISTI : DZ_GIRIS_DEGISTI);
	return S_OK;
}
static HRESULT STDMETHODCALLTYPE b_ozellik(IMMNotificationClient *b, LPCWSTR k, const PROPERTYKEY o) { return S_OK; }

static IMMNotificationClientVtbl b_tablo = {b_sorgu, b_ekle, b_birak, b_durum, b_takildi, b_cikti, b_varsayilan, b_ozellik};
static IMMNotificationClient bildirici = {&b_tablo};

// dz_baslat: bir kez (Go tarafı sıraya koyar).
HRESULT dz_baslat(void) {
	if (sayac) return S_OK;
	static CO_MTA_USAGE_COOKIE cerez;
	HRESULT h = cerez ? S_OK : CoIncrementMTAUsage(&cerez);
	if (FAILED(h)) return h;
	if (!degisti && !(degisti = CreateEventW(NULL, FALSE, FALSE, NULL))) return HRESULT_FROM_WIN32(GetLastError());
	IMMDeviceEnumerator *s = NULL;
	h = CoCreateInstance(&CLSID_MMDeviceEnumerator, NULL, CLSCTX_ALL, &IID_IMMDeviceEnumerator, (void **)&s);
	if (FAILED(h)) return h;
	IMMDeviceEnumerator_RegisterEndpointNotificationCallback(s, &bildirici);
	sayac = s;
	return S_OK;
}

// dz_degisen_bekle: bir şey değişene kadar (en çok ms). Dönüş: DZ_…_DEGISTI bitleri.
LONG dz_degisen_bekle(DWORD ms) {
	WaitForSingleObject(degisti, ms);
	return InterlockedExchange(&degisen, 0);
}

// ------------------------------------------------------------------ aygıtlar

static void metin_al(wchar_t *hedef, const wchar_t *kaynak) { lstrcpynW(hedef, kaynak ? kaynak : L"", DZ_AD); }

static HRESULT aygit_oku(IMMDevice *a, dz_aygit *b) {
	LPWSTR k = NULL;
	HRESULT h = IMMDevice_GetId(a, &k);
	if (FAILED(h)) return h;
	metin_al(b->kimlik, k);
	metin_al(b->ad, k);
	CoTaskMemFree(k);
	IPropertyStore *o = NULL;
	if (SUCCEEDED(IMMDevice_OpenPropertyStore(a, STGM_READ, &o))) {
		PROPVARIANT v;
		PropVariantInit(&v);
		if (SUCCEEDED(IPropertyStore_GetValue(o, &PKEY_Device_FriendlyName, &v)) && v.vt == VT_LPWSTR && v.pwszVal[0]) metin_al(b->ad, v.pwszVal);
		PropVariantClear(&v);
	}
	BIRAK(o);
	return S_OK;
}

// dz_aygitlar: takılı ve açık hoparlörler (cikis) ya da mikrofonlar. Dönüş: sayısı.
int dz_aygitlar(int cikis, dz_aygit *l, int en_cok, HRESULT *h) {
	IMMDeviceCollection *t = NULL;
	UINT n = 0;
	int m = 0;
	*h = IMMDeviceEnumerator_EnumAudioEndpoints(sayac, cikis ? eRender : eCapture, DEVICE_STATE_ACTIVE, &t);
	if (FAILED(*h)) return 0;
	*h = IMMDeviceCollection_GetCount(t, &n);
	for (UINT i = 0; SUCCEEDED(*h) && i < n && m < en_cok; i++) {
		IMMDevice *a = NULL;
		if (SUCCEEDED(IMMDeviceCollection_Item(t, i, &a)) && SUCCEEDED(aygit_oku(a, &l[m]))) m++;
		BIRAK(a);
	}
	BIRAK(t);
	return m;
}

// aygit_al: kimliği verilen aygıt; NULL: varsayılan.
static HRESULT aygit_al(const wchar_t *kimlik, EDataFlow yon, IMMDevice **a) {
	if (kimlik) return IMMDeviceEnumerator_GetDevice(sayac, kimlik, a);
	return IMMDeviceEnumerator_GetDefaultAudioEndpoint(sayac, yon, eConsole, a);
}

HRESULT dz_varsayilan(int cikis, dz_aygit *b) {
	IMMDevice *a = NULL;
	HRESULT h = aygit_al(NULL, cikis ? eRender : eCapture, &a);
	if (SUCCEEDED(h)) h = aygit_oku(a, b);
	BIRAK(a);
	return h;
}

// dz_aygit_bul: kimliğinden aygıt (takılı olmasa da adı bilinir).
HRESULT dz_aygit_bul(const wchar_t *kimlik, dz_aygit *b) {
	IMMDevice *a = NULL;
	HRESULT h = aygit_al(kimlik, eRender, &a);
	if (SUCCEEDED(h)) h = aygit_oku(a, b);
	BIRAK(a);
	return h;
}

static WAVEFORMATEX bicim(int kanal) {
	WAVEFORMATEX b = {WAVE_FORMAT_IEEE_FLOAT, (WORD)kanal, 48000, 48000 * 4 * kanal, (WORD)(4 * kanal), 32, 0};
	return b;
}

// ------------------------------------------------------------------ çalma

struct dz_calma {
	IAudioClient *istemci;
	IAudioRenderClient *cal;
	int kanal;
};

// dz_calma_ac: ms: aygıtın tamponunun boyu (ne kadarının dolu tutulacağına yazan karar verir). Akış
// dz_calma_basla ile başlar.
HRESULT dz_calma_ac(const wchar_t *kimlik, int kanal, int ms, dz_calma **cikti, dz_aygit *aygit, UINT32 *tampon) {
	dz_calma *c = calloc(1, sizeof *c);
	IMMDevice *a = NULL;
	WAVEFORMATEX b = bicim(kanal);
	if (!c) return E_OUTOFMEMORY;
	c->kanal = kanal;
	HRESULT h = aygit_al(kimlik, eRender, &a);
	if (SUCCEEDED(h)) h = aygit_oku(a, aygit);
	if (SUCCEEDED(h)) h = IMMDevice_Activate(a, &IID_IAudioClient, CLSCTX_ALL, NULL, (void **)&c->istemci);
	if (SUCCEEDED(h)) h = IAudioClient_Initialize(c->istemci, AUDCLNT_SHAREMODE_SHARED, CEVIR, ms * 10000LL, 0, &b, NULL);
	if (SUCCEEDED(h)) h = IAudioClient_GetBufferSize(c->istemci, tampon);
	if (SUCCEEDED(h)) h = IAudioClient_GetService(c->istemci, &IID_IAudioRenderClient, (void **)&c->cal);
	BIRAK(a);
	if (FAILED(h)) {
		dz_calma_kapat(c);
		return h;
	}
	*cikti = c;
	return S_OK;
}

// dz_calma_basla: bu kadar çerçeve sessizlikle başlat. Boş tamponla başlayan akışta Wine araya yarım
// saniyeye varan bir sessizlik koyabiliyor, ses hep o kadar geç çalınıyordu.
HRESULT dz_calma_basla(dz_calma *c, UINT32 cerceve) {
	BYTE *p = NULL;
	HRESULT h = IAudioRenderClient_GetBuffer(c->cal, cerceve, &p);
	if (SUCCEEDED(h)) h = IAudioRenderClient_ReleaseBuffer(c->cal, cerceve, AUDCLNT_BUFFERFLAGS_SILENT);
	if (SUCCEEDED(h)) h = IAudioClient_Start(c->istemci);
	return h;
}

// dz_calma_dolu: tamponda çalınmayı bekleyen çerçeve.
HRESULT dz_calma_dolu(dz_calma *c, UINT32 *dolu) { return IAudioClient_GetCurrentPadding(c->istemci, dolu); }

HRESULT dz_calma_yaz(dz_calma *c, const float *veri, UINT32 cerceve) {
	BYTE *p = NULL;
	HRESULT h = IAudioRenderClient_GetBuffer(c->cal, cerceve, &p);
	if (FAILED(h)) return h;
	memcpy(p, veri, cerceve * c->kanal * sizeof(float));
	return IAudioRenderClient_ReleaseBuffer(c->cal, cerceve, 0);
}

void dz_calma_kapat(dz_calma *c) {
	if (!c) return;
	if (c->istemci) IAudioClient_Stop(c->istemci);
	BIRAK(c->cal);
	BIRAK(c->istemci);
	free(c);
}

// ------------------------------------------------------------------ kayıt

struct dz_kayit {
	IAudioClient *istemci;
	IAudioCaptureClient *al;
	HANDLE dur, geldi; // geldi: yeni ses var (yoksa 10 ms'de bir bakılır)
	int olayli, kanal;
};

static dz_kayit *kayit_yeni(int kanal, int olayli) {
	dz_kayit *k = calloc(1, sizeof *k);
	if (!k) return NULL;
	k->kanal = kanal;
	k->olayli = olayli;
	k->dur = CreateEventW(NULL, TRUE, FALSE, NULL);
	k->geldi = CreateEventW(NULL, FALSE, FALSE, NULL);
	return k;
}

static HRESULT kayit_basla(dz_kayit *k, DWORD bayrak) {
	WAVEFORMATEX b = bicim(k->kanal);
	HRESULT h = IAudioClient_Initialize(k->istemci, AUDCLNT_SHAREMODE_SHARED, bayrak, 200 * 10000LL, 0, &b, NULL);
	if (SUCCEEDED(h) && k->olayli) h = IAudioClient_SetEventHandle(k->istemci, k->geldi);
	if (SUCCEEDED(h)) h = IAudioClient_GetService(k->istemci, &IID_IAudioCaptureClient, (void **)&k->al);
	if (SUCCEEDED(h)) h = IAudioClient_Start(k->istemci);
	return h;
}

// dz_kayit_ac: mikrofon; kimlik bir hoparlörünse o hoparlörde çalan her şey (loopback).
HRESULT dz_kayit_ac(const wchar_t *kimlik, int kanal, dz_kayit **cikti, dz_aygit *aygit) {
	IMMDevice *a = NULL;
	IMMEndpoint *u = NULL;
	EDataFlow yon = eCapture;
	dz_kayit *k = NULL;
	HRESULT h = aygit_al(kimlik, eCapture, &a);
	if (SUCCEEDED(h)) h = aygit_oku(a, aygit);
	if (SUCCEEDED(h)) h = IMMDevice_QueryInterface(a, &IID_IMMEndpoint, (void **)&u);
	if (SUCCEEDED(h)) h = IMMEndpoint_GetDataFlow(u, &yon);
	// Hoparlörde çalanın kaydında olay her Windows'ta gelmez: bakılır.
	if (SUCCEEDED(h) && !(k = kayit_yeni(kanal, yon == eCapture))) h = E_OUTOFMEMORY;
	if (SUCCEEDED(h)) h = IMMDevice_Activate(a, &IID_IAudioClient, CLSCTX_ALL, NULL, (void **)&k->istemci);
	if (SUCCEEDED(h)) h = kayit_basla(k, CEVIR | (yon == eCapture ? AUDCLNT_STREAMFLAGS_EVENTCALLBACK : AUDCLNT_STREAMFLAGS_LOOPBACK));
	BIRAK(u);
	BIRAK(a);
	if (FAILED(h)) {
		dz_kayit_kapat(k);
		return h;
	}
	*cikti = k;
	return S_OK;
}

// Uygulamaların sesi (Windows 10 2004+, "process loopback"): mingw başlıklarında henüz yok.
typedef struct {
	int tur; // 1: süreç
	struct {
		DWORD pid;
		int kip; // 0: yalnızca bu süreç ağacı, 1: bu süreç ağacı dışındakiler
	} surec;
} etkinlestirme;

// Etkinleştirme eşzamansızdır, bitince bu nesne çağrılır (IAgileObject: hangi daireden olursa).
typedef struct {
	IActivateAudioInterfaceCompletionHandler h;
	LONG sayi;
	HANDLE bitti;
} bekleyen;

static HRESULT STDMETHODCALLTYPE e_sorgu(IActivateAudioInterfaceCompletionHandler *b, REFIID kim, void **cikti) {
	if (IsEqualIID(kim, &IID_IUnknown) || IsEqualIID(kim, &IID_IAgileObject) || IsEqualIID(kim, &IID_IActivateAudioInterfaceCompletionHandler)) {
		InterlockedIncrement(&((bekleyen *)b)->sayi);
		*cikti = b;
		return S_OK;
	}
	*cikti = NULL;
	return E_NOINTERFACE;
}
static ULONG STDMETHODCALLTYPE e_ekle(IActivateAudioInterfaceCompletionHandler *b) { return InterlockedIncrement(&((bekleyen *)b)->sayi); }
static ULONG STDMETHODCALLTYPE e_birak(IActivateAudioInterfaceCompletionHandler *b) {
	LONG n = InterlockedDecrement(&((bekleyen *)b)->sayi);
	if (!n) {
		CloseHandle(((bekleyen *)b)->bitti);
		free(b);
	}
	return n;
}
static HRESULT STDMETHODCALLTYPE e_bitti(IActivateAudioInterfaceCompletionHandler *b, IActivateAudioInterfaceAsyncOperation *o) {
	SetEvent(((bekleyen *)b)->bitti);
	return S_OK;
}

static IActivateAudioInterfaceCompletionHandlerVtbl e_tablo = {e_sorgu, e_ekle, e_birak, e_bitti};

typedef HRESULT(WINAPI *etkinlestir_fn)(LPCWSTR, REFIID, PROPVARIANT *, IActivateAudioInterfaceCompletionHandler *, IActivateAudioInterfaceAsyncOperation **);

// dz_kayit_uygulamalar: haric süreci (ve çocukları) dışında bilgisayarda çalan her şey.
HRESULT dz_kayit_uygulamalar(DWORD haric, int kanal, dz_kayit **cikti) {
	etkinlestir_fn etkinlestir = (etkinlestir_fn)sistemden(L"mmdevapi.dll", "ActivateAudioInterfaceAsync");
	if (!etkinlestir) return E_NOTIMPL;
	bekleyen *b = calloc(1, sizeof *b);
	dz_kayit *k = kayit_yeni(kanal, 1);
	if (!b || !k) {
		free(b);
		dz_kayit_kapat(k);
		return E_OUTOFMEMORY;
	}
	b->h.lpVtbl = &e_tablo;
	b->sayi = 1;
	b->bitti = CreateEventW(NULL, TRUE, FALSE, NULL);
	etkinlestirme e = {1, {haric, 1}};
	PROPVARIANT v;
	PropVariantInit(&v);
	v.vt = VT_BLOB;
	v.blob.cbSize = sizeof e;
	v.blob.pBlobData = (BYTE *)&e;
	IActivateAudioInterfaceAsyncOperation *is = NULL;
	IUnknown *istemci = NULL;
	HRESULT h = etkinlestir(L"VAD\\Process_Loopback", &IID_IAudioClient, &v, &b->h, &is), sonuc = E_FAIL;
	if (SUCCEEDED(h)) h = WaitForSingleObject(b->bitti, 5000) == WAIT_OBJECT_0 ? S_OK : HRESULT_FROM_WIN32(ERROR_TIMEOUT);
	if (SUCCEEDED(h)) h = IActivateAudioInterfaceAsyncOperation_GetActivateResult(is, &sonuc, &istemci);
	if (SUCCEEDED(h)) h = sonuc;
	if (SUCCEEDED(h)) h = IUnknown_QueryInterface(istemci, &IID_IAudioClient, (void **)&k->istemci);
	if (SUCCEEDED(h)) h = kayit_basla(k, AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | CEVIR);
	BIRAK(istemci);
	BIRAK(is);
	e_birak(&b->h);
	if (FAILED(h)) {
		dz_kayit_kapat(k);
		return h;
	}
	*cikti = k;
	return S_OK;
}

// dz_kayit_bekle: ses gelene kadar bekler. Dönüş: sıradaki paketin çerçeve sayısı (uygulamaların sesinde
// GetBufferSize anlamsız büyük sayılar verebiliyor: yer buna göre ayrılır); 0: durduruldu; -1: hata.
int dz_kayit_bekle(dz_kayit *k) {
	HANDLE l[2] = {k->dur, k->geldi};
	for (;;) {
		UINT32 n = 0;
		if (WaitForSingleObject(k->dur, 0) == WAIT_OBJECT_0) return 0;
		if (FAILED(IAudioCaptureClient_GetNextPacketSize(k->al, &n))) return -1;
		if (n > 0) return (int)n;
		WaitForMultipleObjects(k->olayli ? 2 : 1, l, FALSE, k->olayli ? 500 : 10);
	}
}

// dz_kayit_oku: sıradaki paket (en çok sig çerçeve). Dönüş: okunan çerçeve; -1: hata.
int dz_kayit_oku(dz_kayit *k, float *veri, int sig) {
	BYTE *p = NULL;
	UINT32 n = 0;
	DWORD bayrak = 0;
	HRESULT h = IAudioCaptureClient_GetBuffer(k->al, &p, &n, &bayrak, NULL, NULL);
	if (FAILED(h)) return -1;
	if (h == AUDCLNT_S_BUFFER_EMPTY) return 0;
	int m = (int)n < sig ? (int)n : sig;
	if (!p || (bayrak & AUDCLNT_BUFFERFLAGS_SILENT))
		memset(veri, 0, (size_t)m * k->kanal * sizeof(float));
	else
		memcpy(veri, p, (size_t)m * k->kanal * sizeof(float));
	IAudioCaptureClient_ReleaseBuffer(k->al, n);
	return m;
}

// dz_kayit_oncelik: çağıran iş parçacığı ses işliyor (makine meşgulken de sırası gecikmesin).
void dz_kayit_oncelik(void) {
	typedef HANDLE(WINAPI * oncelik_fn)(LPCWSTR, LPDWORD);
	oncelik_fn oncelik = (oncelik_fn)sistemden(L"avrt.dll", "AvSetMmThreadCharacteristicsW");
	DWORD sira = 0;
	if (oncelik) oncelik(L"Audio", &sira);
}

void dz_kayit_dur(dz_kayit *k) { SetEvent(k->dur); }

void dz_kayit_kapat(dz_kayit *k) {
	if (!k) return;
	if (k->istemci) IAudioClient_Stop(k->istemci);
	BIRAK(k->al);
	BIRAK(k->istemci);
	if (k->dur) CloseHandle(k->dur);
	if (k->geldi) CloseHandle(k->geldi);
	free(k);
}
