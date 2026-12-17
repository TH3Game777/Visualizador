# Visualizador 2.0

Explora tus fotos y videos desde el navegador con las flechas del teclado, los botones en pantalla o gestos táctiles. La galería recorre las subcarpetas de tu colección, mezcla el orden en cada visita y vuelve a bloquearse cuando la ventana pierde el foco.

El preparador crea copias MP4 con video H.264 y audio AAC para facilitar la reproducción. Usa un índice SQLite y huellas SHA-256 para reconocer el mismo contenido aunque cambies el nombre o la ubicación del archivo. Los originales se conservan. Si una copia falla, el visor puede recurrir al original cuando el navegador admite su formato.

## Probar sin usar tu colección

Necesitas Node.js 24 o posterior y los comandos `ffmpeg` y `ffprobe` disponibles en el `PATH`. Desde la raíz del repositorio ejecuta lo siguiente.

```sh
node Pruebas/ensayo.mjs
```

El ensayo genera tres imágenes y dos videos en una carpeta temporal. Comprueba el catálogo, el bloqueo, la reutilización de copias y la detección de daños. Al terminar retira los datos de prueba.

Para comprobar también la reproducción en una pantalla móvil emulada, instala Playwright con Chromium o define `PLAYWRIGHT_DIR` y `CHROME_PATH` con las rutas de tu instalación. Ejecuta `node Pruebas/ensayo.mjs --navegador`. La prueba emulada deja pendiente la comprobación en dispositivos físicos.

## Preparar una instalación local

Clona el repositorio en una carpeta llamada `Público`. Crea `Privado` a su lado. Mantén la colección de fotos y videos fuera de ambas carpetas.

```text
Visualizador/
├── Público/                         ← repositorio
│   ├── App/
│   ├── Documentación/
│   ├── Ejemplos/
│   └── Pruebas/
├── Privado/
│   └── Instalación/
│       └── Configuración/
│           ├── config.json
│           └── acceso.json
└── Biblioteca de ejemplo/           ← colección de medios
```

Para una instalación nueva, copia los dos archivos de [Ejemplos](Ejemplos) en `Privado/Instalación/Configuración` y quita `.ejemplo` de sus nombres. Si ya tienes una configuración, consérvala.

- En `config.json`, ajusta `images_folder` a la carpeta de medios. Las rutas relativas parten de la carpeta que contiene el archivo. El ejemplo apunta a `Biblioteca de ejemplo` y escucha en `127.0.0.1` por el puerto `17867`.
- En `acceso.json`, define en privado de 3 a 16 pares `[mínimo, máximo]` dentro de `intervalos`. Cada par indica la pausa permitida entre dos pulsaciones, en milisegundos. Usa valores positivos, con el máximo igual o superior al mínimo y hasta 10 000. Tres intervalos requieren cuatro pulsaciones. El ejemplo vacío impide iniciar el visor.

**Uso local.** Conserva la dirección de bucle local. El patrón de pulsaciones no sustituye la autenticación de red. Evita exponer el servidor directamente a Internet.

## Abrir la galería

Desde `Público`, prepara las copias de video y después inicia el visor. En Windows también puedes ejecutar `App/preparar-videos.bat` para el primer paso.

```sh
node App/prepare-videos.mjs
node App/server.mjs --config "../Privado/Instalación/Configuración/config.json"
```

Cuando aparezca «Visor listo», abre [la galería local](http://127.0.0.1:17867/) o usa el puerto que elegiste. La portada «Sitio en construcción» indica que la galería está bloqueada. Pulsa sobre ella siguiendo tu patrón para entrar. Para detener el servidor, presiona `Ctrl+C` en la terminal.

El índice, las copias optimizadas y los registros se guardan en `Privado`. Consulta la [guía de operación y recuperación](Documentación/Operación.md) para revisar un informe, respaldar el índice o investigar una copia dañada.

## Antes de contribuir

Activa los controles locales en cada clon y ejecuta la revisión de privacidad.

```sh
git config --local core.hooksPath .githooks
node Pruebas/privacidad.mjs
```

La revisión comprueba archivos, cambios preparados e historial local alcanzable. Revisa también a mano el contenido, la autoría y los mensajes de los commits. Mantén fuera del repositorio tu configuración, el patrón de acceso, los medios y los registros.
