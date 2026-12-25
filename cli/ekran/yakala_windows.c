// Windows'ta ekran yakalama. Asıl yol DXGI'nin masaüstü çoğaltmasıdır (Windows 8+): görüntü ekran
// kartından hazır gelir, tam ekran oyunlar da görünür. Çoğaltılamayan ekran (döndürülmüş monitör, bütün
// monitörler birden, görüntüyü başka kartın verdiği bazı dizüstüler, uzak masaüstü) GDI ile okunur: her
// yerde çalışır, yavaştır.
//
// Kareler GDI'nin de çizebildiği bir belleğe (DIB) alınır, fare imleci üstüne çizilir (iki yol da imleci
// görüntüye katmaz). GDI bağlamları açıldıkları iş parçacığına aittir: hepsi aynısından çağrılır.

#define COBJMACROS
#define INITGUID
#include "yakala_windows.h"

#include <d3d11.h>
#include <dxgi1_2.h>
#include <stdlib.h>
#include <string.h>

#define BIRAK(x)                                 \
	do {                                         \
		if (x) IUnknown_Release((IUnknown *)(x)); \
		(x) = NULL;                              \
	} while (0)

// Sistem kitaplığındaki işlev: kitaplık yalnızca Windows'un klasöründen yüklenir (program çoğu zaman
// İndirilenler'den çalışır; oraya bırakılmış aynı adlı bir DLL yüklenmemeli).
static void *sistemden(const wchar_t *kitaplik, const char *islev) {
	HMODULE m = LoadLibraryExW(kitaplik, NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
	return m ? (void *)GetProcAddress(m, islev) : NULL;
}

// dz_dpi: bu iş parçacığında koordinatlar gerçek pikseldir (ölçeklenmiş ekranlarda küçültülmez).
void dz_dpi(void) {
	typedef HANDLE(WINAPI * dpi_fn)(HANDLE);
	dpi_fn f = (dpi_fn)sistemden(L"user32.dll", "SetThreadDpiAwarenessContext");
	if (!f || (!f((HANDLE)-4) && !f((HANDLE)-3))) SetProcessDPIAware(); // -4: monitör başına (2), -3: monitör başına
}

// ------------------------------------------------------------------ monitörler

typedef struct {
	dz_monitor *l;
	int n, en_cok;
} liste;

static BOOL CALLBACK monitor_ekle(HMONITOR m, HDC dc, LPRECT r, LPARAM p) {
	liste *t = (liste *)p;
	MONITORINFOEXW b;
	b.cbSize = sizeof b;
	if (t->n < t->en_cok && GetMonitorInfoW(m, (MONITORINFO *)&b)) {
		dz_monitor *k = &t->l[t->n++];
		memset(k, 0, sizeof *k);
		lstrcpynW(k->aygit, b.szDevice, 32);
		k->x = b.rcMonitor.left;
		k->y = b.rcMonitor.top;
		k->g = b.rcMonitor.right - b.rcMonitor.left;
		k->yuk = b.rcMonitor.bottom - b.rcMonitor.top;
		k->birincil = (b.dwFlags & MONITORINFOF_PRIMARY) != 0;
	}
	return TRUE;
}

// modeller: monitörlerin modeli (Ayarlar → Ekran'da görünen ad).
static void modeller(dz_monitor *l, int n) {
	UINT32 yn = 0, kn = 0;
	if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &yn, &kn) != ERROR_SUCCESS || !yn) return;
	DISPLAYCONFIG_PATH_INFO *yollar = calloc(yn, sizeof *yollar);
	DISPLAYCONFIG_MODE_INFO *kipler = calloc(kn ? kn : 1, sizeof *kipler);
	if (yollar && kipler && QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &yn, yollar, &kn, kipler, NULL) == ERROR_SUCCESS) {
		for (UINT32 i = 0; i < yn; i++) {
			DISPLAYCONFIG_SOURCE_DEVICE_NAME kaynak = {{DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, sizeof kaynak, yollar[i].sourceInfo.adapterId, yollar[i].sourceInfo.id}};
			DISPLAYCONFIG_TARGET_DEVICE_NAME hedef = {{DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, sizeof hedef, yollar[i].targetInfo.adapterId, yollar[i].targetInfo.id}};
			if (DisplayConfigGetDeviceInfo(&kaynak.header) != ERROR_SUCCESS || DisplayConfigGetDeviceInfo(&hedef.header) != ERROR_SUCCESS) continue;
			for (int k = 0; k < n; k++)
				if (!lstrcmpW(l[k].aygit, kaynak.viewGdiDeviceName)) lstrcpynW(l[k].ad, hedef.monitorFriendlyDeviceName, 64);
		}
	}
	free(yollar);
	free(kipler);
}

static int monitorleri_al(dz_monitor *l, int en_cok) {
	liste t = {l, 0, en_cok};
	EnumDisplayMonitors(NULL, NULL, monitor_ekle, (LPARAM)&t);
	return t.n;
}

int dz_monitorler(dz_monitor *l, int en_cok) {
	int n = monitorleri_al(l, en_cok);
	modeller(l, n);
	return n;
}

// ------------------------------------------------------------------ yakalama

struct dz_ekran {
	wchar_t aygit[32]; // boş: bütün monitörler
	RECT yer;          // sanal masaüstündeki yeri
	DWORD bakildi;     // yerine en son bakılan an

	HDC ekran, bellek;
	HBITMAP resim;
	HGDIOBJ onceki;
	void *pikseller;
	int hazir;         // resimde bir kare var
	CURSORINFO imlec;  // karedeki imleç

	int dxgiYok;       // bu ekran çoğaltılamıyor
	DWORD dxgiDenendi; // en son denenen an
	ID3D11Device *kart;
	ID3D11DeviceContext *baglam;
	IDXGIOutputDuplication *cogaltma;
	ID3D11Texture2D *kopya;
	int tutulan;       // çoğaltmadan alınmış kare bırakılmadı
	int kopyaDolu;
	int imlecAyri;     // imleç görüntüde yok (görüntüdeyse bir daha çizilmez)
};

static void dxgi_kapat(dz_ekran *e) {
	if (e->tutulan) IDXGIOutputDuplication_ReleaseFrame(e->cogaltma);
	e->tutulan = e->kopyaDolu = 0;
	BIRAK(e->kopya);
	BIRAK(e->cogaltma);
	BIRAK(e->baglam);
	BIRAK(e->kart);
}

// cikis_bul: monitörü süren kart ve çıkışı.
static HRESULT cikis_bul(const wchar_t *aygit, IDXGIAdapter1 **kart, IDXGIOutput **cikis) {
	typedef HRESULT(WINAPI * fabrika_fn)(REFIID, void **);
	fabrika_fn yeni = (fabrika_fn)sistemden(L"dxgi.dll", "CreateDXGIFactory1");
	IDXGIFactory1 *f = NULL;
	HRESULT h = yeni ? yeni(&IID_IDXGIFactory1, (void **)&f) : E_NOTIMPL;
	if (FAILED(h)) return h;
	for (UINT i = 0; !*cikis && IDXGIFactory1_EnumAdapters1(f, i, kart) == S_OK; i++) {
		for (UINT j = 0; IDXGIAdapter1_EnumOutputs(*kart, j, cikis) == S_OK; j++) {
			DXGI_OUTPUT_DESC t;
			if (SUCCEEDED(IDXGIOutput_GetDesc(*cikis, &t)) && !lstrcmpW(t.DeviceName, aygit)) break;
			BIRAK(*cikis);
		}
		if (!*cikis) BIRAK(*kart);
	}
	BIRAK(f);
	return *cikis ? S_OK : DXGI_ERROR_NOT_FOUND;
}

static HRESULT dxgi_ac(dz_ekran *e) {
	PFN_D3D11_CREATE_DEVICE kart_ac = (PFN_D3D11_CREATE_DEVICE)sistemden(L"d3d11.dll", "D3D11CreateDevice");
	IDXGIAdapter1 *kart = NULL;
	IDXGIOutput *cikis = NULL;
	IDXGIOutput1 *cikis1 = NULL;
	DXGI_OUTDUPL_DESC t;
	HRESULT h = kart_ac ? cikis_bul(e->aygit, &kart, &cikis) : E_NOTIMPL;
	if (SUCCEEDED(h)) h = kart_ac((IDXGIAdapter *)kart, D3D_DRIVER_TYPE_UNKNOWN, NULL, 0, NULL, 0, D3D11_SDK_VERSION, &e->kart, NULL, &e->baglam);
	if (SUCCEEDED(h)) h = IDXGIOutput_QueryInterface(cikis, &IID_IDXGIOutput1, (void **)&cikis1);
	if (SUCCEEDED(h)) h = IDXGIOutput1_DuplicateOutput(cikis1, (IUnknown *)e->kart, &e->cogaltma);
	if (SUCCEEDED(h)) {
		IDXGIOutputDuplication_GetDesc(e->cogaltma, &t);
		// Döndürülmüş ekranın görüntüsü döndürülmemiş gelir.
		if (t.Rotation > DXGI_MODE_ROTATION_IDENTITY) h = DXGI_ERROR_UNSUPPORTED;
		if (t.ModeDesc.Width != (UINT)(e->yer.right - e->yer.left) || t.ModeDesc.Height != (UINT)(e->yer.bottom - e->yer.top)) h = DXGI_ERROR_UNSUPPORTED;
	}
	BIRAK(cikis1);
	BIRAK(cikis);
	BIRAK(kart);
	if (FAILED(h)) dxgi_kapat(e);
	e->imlecAyri = 1;
	return h;
}

// dxgi_yeni: ekranda değişen varsa kopyaya al. Dönüş: 1: yeni görüntü, 0: değişmedi, <0: çoğaltma bitti
// (çözünürlük değişti, tam ekran oyun açıldı, ekran kilitlendi).
static int dxgi_yeni(dz_ekran *e) {
	if (e->tutulan) IDXGIOutputDuplication_ReleaseFrame(e->cogaltma);
	e->tutulan = 0;
	DXGI_OUTDUPL_FRAME_INFO b;
	IDXGIResource *r = NULL;
	ID3D11Texture2D *doku = NULL;
	HRESULT h = IDXGIOutputDuplication_AcquireNextFrame(e->cogaltma, 0, &b, &r);
	if (h == DXGI_ERROR_WAIT_TIMEOUT) return 0;
	if (FAILED(h)) return -1;
	e->tutulan = 1;
	if (b.LastMouseUpdateTime.QuadPart) e->imlecAyri = b.PointerPosition.Visible;
	int yeni = b.LastPresentTime.QuadPart != 0; // değilse yalnızca imleç oynadı
	if (yeni) {
		h = IDXGIResource_QueryInterface(r, &IID_ID3D11Texture2D, (void **)&doku);
		if (SUCCEEDED(h) && !e->kopya) {
			D3D11_TEXTURE2D_DESC t;
			ID3D11Texture2D_GetDesc(doku, &t);
			t.Usage = D3D11_USAGE_STAGING;
			t.BindFlags = t.MiscFlags = 0;
			t.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
			h = ID3D11Device_CreateTexture2D(e->kart, &t, NULL, &e->kopya);
		}
		if (SUCCEEDED(h)) ID3D11DeviceContext_CopyResource(e->baglam, (ID3D11Resource *)e->kopya, (ID3D11Resource *)doku);
		e->kopyaDolu = SUCCEEDED(h);
	}
	BIRAK(doku);
	BIRAK(r);
	return FAILED(h) ? -1 : yeni;
}

// dxgi_oku: kopyayı resme al.
static int dxgi_oku(dz_ekran *e) {
	D3D11_MAPPED_SUBRESOURCE m;
	if (FAILED(ID3D11DeviceContext_Map(e->baglam, (ID3D11Resource *)e->kopya, 0, D3D11_MAP_READ, 0, &m))) return 0;
	size_t satir = (size_t)(e->yer.right - e->yer.left) * 4;
	for (int j = 0; j < e->yer.bottom - e->yer.top; j++) memcpy((BYTE *)e->pikseller + j * satir, (BYTE *)m.pData + (size_t)j * m.RowPitch, satir);
	ID3D11DeviceContext_Unmap(e->baglam, (ID3D11Resource *)e->kopya, 0);
	return 1;
}

// yer_al: yakalanan ekranın şimdiki yeri. Dönüş: 0: takılı değil.
static int yer_al(dz_ekran *e, RECT *r) {
	if (!e->aygit[0]) {
		r->left = GetSystemMetrics(SM_XVIRTUALSCREEN);
		r->top = GetSystemMetrics(SM_YVIRTUALSCREEN);
		r->right = r->left + GetSystemMetrics(SM_CXVIRTUALSCREEN);
		r->bottom = r->top + GetSystemMetrics(SM_CYVIRTUALSCREEN);
		return r->right > r->left && r->bottom > r->top;
	}
	dz_monitor l[32];
	for (int i = monitorleri_al(l, 32) - 1; i >= 0; i--)
		if (!lstrcmpW(l[i].aygit, e->aygit)) {
			SetRect(r, l[i].x, l[i].y, l[i].x + l[i].g, l[i].y + l[i].yuk);
			return 1;
		}
	return 0;
}

static void resim_kapat(dz_ekran *e) {
	if (e->bellek && e->onceki) SelectObject(e->bellek, e->onceki);
	if (e->resim) DeleteObject(e->resim);
	e->onceki = NULL;
	e->resim = NULL;
	e->pikseller = NULL;
	e->hazir = 0;
}

// yerlestir: ekranın yeri ya da boyu değiştiyse resim ve çoğaltma yeniden açılır. Dönüş: 0: ekran yok.
static int yerlestir(dz_ekran *e) {
	RECT r;
	if (!yer_al(e, &r)) return 0;
	if (e->resim && EqualRect(&r, &e->yer)) return 1;
	dxgi_kapat(e);
	resim_kapat(e);
	e->dxgiYok = !e->aygit[0];
	e->dxgiDenendi = 0;
	e->yer = r;
	BITMAPINFO b = {0};
	b.bmiHeader.biSize = sizeof b.bmiHeader;
	b.bmiHeader.biWidth = r.right - r.left;
	b.bmiHeader.biHeight = -(r.bottom - r.top); // yukarıdan aşağı
	b.bmiHeader.biPlanes = 1;
	b.bmiHeader.biBitCount = 32;
	b.bmiHeader.biCompression = BI_RGB;
	e->resim = CreateDIBSection(e->ekran, &b, DIB_RGB_COLORS, &e->pikseller, NULL, 0);
	if (!e->resim) return 0;
	e->onceki = SelectObject(e->bellek, e->resim);
	return 1;
}

static void imlec_ciz(dz_ekran *e, const CURSORINFO *c) {
	ICONINFO b;
	if (!(c->flags & CURSOR_SHOWING) || !GetIconInfo(c->hCursor, &b)) return;
	if (b.hbmMask) DeleteObject(b.hbmMask);
	if (b.hbmColor) DeleteObject(b.hbmColor);
	DrawIconEx(e->bellek, c->ptScreenPos.x - (int)b.xHotspot - e->yer.left, c->ptScreenPos.y - (int)b.yHotspot - e->yer.top, c->hCursor, 0, 0, 0, NULL, DI_NORMAL);
}

// dz_ekran_ac: aygit: monitörün adı; NULL: bütün monitörler. Dönüş: NULL: masaüstüne erişilemiyor.
dz_ekran *dz_ekran_ac(const wchar_t *aygit) {
	dz_ekran *e = calloc(1, sizeof *e);
	if (!e) return NULL;
	if (aygit) lstrcpynW(e->aygit, aygit, 32);
	e->ekran = CreateDCW(L"DISPLAY", NULL, NULL, NULL);
	e->bellek = e->ekran ? CreateCompatibleDC(e->ekran) : NULL;
	if (e->bellek && yerlestir(e)) return e;
	dz_ekran_kapat(e);
	return NULL;
}

// dz_ekran_kare: son kare (BGRx, satır boyu g×4; bir sonraki çağrıya kadar geçerli). Dönüş: 1: tamam,
// 0: şu an okunamıyor (kilit ekranı, yönetici izni sorusu), -1: monitör takılı değil.
int dz_ekran_kare(dz_ekran *e, const void **veri, int *g, int *yuk) {
	DWORD an = GetTickCount();
	if (!e->resim || an - e->bakildi > 500) {
		e->bakildi = an;
		if (!yerlestir(e)) {
			resim_kapat(e);
			return -1;
		}
	}
	int yeni = 1;
	if (e->cogaltma && (yeni = dxgi_yeni(e)) < 0) {
		dxgi_kapat(e);
		if (!yerlestir(e)) return -1;
		yeni = 1;
	}
	if (!e->cogaltma && !e->dxgiYok && (!e->dxgiDenendi || an - e->dxgiDenendi > 1000)) {
		HRESULT h = dxgi_ac(e);
		e->dxgiDenendi = an ? an : 1;
		// Kilit ekranında ve kip değişirken olmaz, sonra olur; ötekiler bu ekranda hiç olmaz.
		e->dxgiYok = FAILED(h) && h != E_ACCESSDENIED && h != DXGI_ERROR_ACCESS_LOST && h != DXGI_ERROR_NOT_CURRENTLY_AVAILABLE && h != DXGI_ERROR_SESSION_DISCONNECTED && h != DXGI_ERROR_MODE_CHANGE_IN_PROGRESS;
	}
	CURSORINFO c;
	c.cbSize = sizeof c;
	if (!GetCursorInfo(&c) || (e->cogaltma && !e->imlecAyri)) c.flags = 0;
	int ayni = c.flags == e->imlec.flags && c.hCursor == e->imlec.hCursor && c.ptScreenPos.x == e->imlec.ptScreenPos.x && c.ptScreenPos.y == e->imlec.ptScreenPos.y;
	if (yeni || !ayni || !e->hazir) {
		// Çoğaltmanın ilk karesi gelene kadar da GDI'ninki: bazı kartlar önce boş (kara) kare verir.
		int tamam = e->kopyaDolu ? dxgi_oku(e) : BitBlt(e->bellek, 0, 0, e->yer.right - e->yer.left, e->yer.bottom - e->yer.top, e->ekran, e->yer.left, e->yer.top, SRCCOPY);
		if (!tamam) return 0;
		imlec_ciz(e, &c);
		GdiFlush();
		e->imlec = c;
		e->hazir = 1;
	}
	*veri = e->pikseller;
	*g = e->yer.right - e->yer.left;
	*yuk = e->yer.bottom - e->yer.top;
	return 1;
}

// dz_ekran_dxgi: görüntü DXGI'den mi geliyor (değilse GDI'den).
int dz_ekran_dxgi(dz_ekran *e) { return e->cogaltma != NULL; }

void dz_ekran_kapat(dz_ekran *e) {
	if (!e) return;
	dxgi_kapat(e);
	resim_kapat(e);
	if (e->bellek) DeleteDC(e->bellek);
	if (e->ekran) DeleteDC(e->ekran);
	free(e);
}
