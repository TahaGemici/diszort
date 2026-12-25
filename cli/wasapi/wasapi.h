// WASAPI'nin (Windows'un ses arayüzü) Go'dan çağrılan yüzü; açıklamalar wasapi.c'de.
#ifndef DISZORT_WASAPI_H
#define DISZORT_WASAPI_H

#define WIN32_LEAN_AND_MEAN
#include <windows.h>

#define DZ_AD 256

typedef struct {
	wchar_t kimlik[DZ_AD]; // uç noktanın kimliği ({0.0.0.…}.{…})
	wchar_t ad[DZ_AD];     // görünen adı
} dz_aygit;

typedef struct dz_calma dz_calma;
typedef struct dz_kayit dz_kayit;

enum { DZ_CIKIS_DEGISTI = 1, DZ_GIRIS_DEGISTI = 2, DZ_AYGIT_DEGISTI = 4 };

HRESULT dz_baslat(void);
LONG dz_degisen_bekle(DWORD ms);

int dz_aygitlar(int cikis, dz_aygit *l, int en_cok, HRESULT *h);
HRESULT dz_varsayilan(int cikis, dz_aygit *a);
HRESULT dz_aygit_bul(const wchar_t *kimlik, dz_aygit *a);

HRESULT dz_calma_ac(const wchar_t *kimlik, int kanal, int ms, dz_calma **cikti, dz_aygit *aygit, UINT32 *tampon);
HRESULT dz_calma_basla(dz_calma *c, UINT32 cerceve);
HRESULT dz_calma_dolu(dz_calma *c, UINT32 *dolu);
HRESULT dz_calma_yaz(dz_calma *c, const float *veri, UINT32 cerceve);
void dz_calma_kapat(dz_calma *c);

HRESULT dz_kayit_ac(const wchar_t *kimlik, int kanal, dz_kayit **cikti, dz_aygit *aygit);
HRESULT dz_kayit_uygulamalar(DWORD haric, int kanal, dz_kayit **cikti);
int dz_kayit_bekle(dz_kayit *k);
int dz_kayit_oku(dz_kayit *k, float *veri, int sig);
void dz_kayit_oncelik(void);
void dz_kayit_dur(dz_kayit *k);
void dz_kayit_kapat(dz_kayit *k);

#endif
