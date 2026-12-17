# Galería local

La carpeta App contiene un visor local y un preparador de videos. Solo el contenido de Público pertenece al repositorio. El equipo guarda los ajustes, el índice, las copias y la auditoría en la carpeta hermana Privado.

## Prueba aislada

Se necesitan Node.js 24 o posterior, FFmpeg y FFprobe en el PATH. Desde la raíz de este repositorio ejecuta `node Pruebas/ensayo.mjs`. La prueba crea archivos ficticios y los retira al terminar. No usa la configuración de la instalación.

Para incluir la reproducción en una ventana móvil emulada, instala Playwright con su navegador o indica las ubicaciones locales en PLAYWRIGHT_DIR y CHROME_PATH. Ejecuta `node Pruebas/ensayo.mjs --navegador`. No confirma reproducción en un dispositivo físico.

## Instalación y preparación

1. Conserva el código bajo Público y crea `Privado/Instalación/Configuración` como ruta hermana de Público desde la raíz del proyecto. Mantén la colección fuera de las dos carpetas.
2. Solo en una nueva instalación, copia `Ejemplos/config.ejemplo.json` como `config.json` dentro de Configuración. Indica la carpeta de medios en `images_folder`. Las rutas relativas parten del archivo de configuración. Selecciona un puerto libre y conserva la interfaz de bucle local.
3. El visor necesita `acceso.json` en la misma carpeta. El ejemplo vacío no permite acceso. Para una instalación nueva define en privado una lista de 3 a 16 intervalos entre pulsaciones, cada uno con un mínimo y un máximo positivos en milisegundos. Nunca publiques estos valores. Un patrón de pulsaciones no sustituye un control de acceso de red.
4. En Windows usa `App/preparar-videos.bat`. En otros entornos ejecuta `node App/prepare-videos.mjs`. El preparador y el visor deben compartir el mismo archivo privado de configuración. La preparación admite la ruta como primer argumento. El servidor la recibe de forma explícita mediante `--config`.

El código no instala servicios, cambia puertos del sistema ni crea tareas. Consulta [Operación](Documentación/Operación.md) para revisar las copias y los informes.

## Revisión antes de publicar

Ejecuta `node Pruebas/privacidad.mjs` y revisa manualmente los archivos, las fotografías de pantalla, los nombres de autor, los mensajes de los cambios y la historia de Git. En una copia Git nueva, configura los controles locales con `git config --local core.hooksPath .githooks`. La comprobación examina contenidos del árbol, índice e historial local alcanzable. Es una ayuda y puede omitir datos personales en texto libre. No se realiza ninguna publicación automática.
