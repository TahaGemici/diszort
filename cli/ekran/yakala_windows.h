// Windows'ta ekran yakalamanın Go'dan çağrılan yüzü; açıklamalar yakala_windows.c'de.
#ifndef DISZORT_YAKALA_H
#define DISZORT_YAKALA_H

#define WIN32_LEAN_AND_MEAN
#include <windows.h>

typedef struct {
	wchar_t aygit[32]; // Windows'un verdiği ad (\\.\DISPLAY1)
	wchar_t ad[64];    // modeli ("DELL U2720Q"); bilinmiyorsa boş
	int x, y, g, yuk;
	int birincil;
} dz_monitor;

typedef struct dz_ekran dz_ekran;

void dz_dpi(void);
int dz_monitorler(dz_monitor *l, int en_cok);

dz_ekran *dz_ekran_ac(const wchar_t *aygit);
int dz_ekran_kare(dz_ekran *e, const void **veri, int *g, int *yuk);
int dz_ekran_dxgi(dz_ekran *e);
void dz_ekran_kapat(dz_ekran *e);

#endif
