# Operación y recuperación

## Qué se conserva

El preparador calcula SHA-256 por bloques y avanza archivo por archivo. La primera lectura de una biblioteca grande puede tardar. El índice SQLite conserva las huellas y una referencia opaca a cada ubicación. Tamaño, identidad del archivo y tiempos permiten reutilizar una huella ya calculada. Si cambia la ruta, se vuelve a comprobar el contenido. Se conserva una copia por contenido y perfil de conversión aunque haya varios nombres en el catálogo.

Conserva juntos `Privado/Instalación/Datos/indice.sqlite` y `Privado/Instalación/Datos/Videos optimizados`. Cierra los procesos antes de respaldar esta carpeta completa, incluidos los archivos auxiliares de SQLite. Un archivo de video sin registro de integridad no se adopta automáticamente. Las copias de versiones anteriores requieren inventario y validación por separado.

## Qué se comprueba

El preparador verifica la huella, el formato, la presencia de video, el número de pistas de audio, la duración y la decodificación completa con FFmpeg. Comprueba también las copias encontradas al repetir la preparación. Los videos HDR permanecen como originales. No se infiere la calidad perceptual del sonido ni de la imagen a partir de estas pruebas.

El visor verifica la huella de una copia en su primera consulta y vuelve a comprobarla si cambian sus metadatos. Si falla, mantiene el original disponible. Los navegadores que no admitan el formato original podrían no reproducirlo.

## Cómo revisar un fallo

- Consulta el informe JSON por ejecución en `Privado/Auditoría/Optimización`. Un código de salida distinto de cero indica que se requiere revisión. Integridad y Errores guardan eventos asociados por ejecución y recurso anónimo.
- Una copia que no supera los controles se conserva en su sitio y queda pendiente. Para una copia indexada, busca el identificador del informe de preparación con extensión MP4 en Videos optimizados. Confirma el nombre en la columna `file` de la tabla `copies`. Filtra por `status = 'pendiente'`. Un error anterior a la indexación puede carecer de copia asociada.
- Antes de reparar, detén las operaciones, confirma la ubicación mediante el índice y respalda la copia dañada en una carpeta separada y privada. Solo con autorización, aparta esa copia y vuelve a ejecutar el preparador para generar una nueva. Nunca apartes el original.
- Verifica el informe nuevo, la duración, el audio y la reproducción antes de aceptar la reparación.

## Registro y navegador

Los registros diarios son JSON por líneas, con hora UTC, proceso, ejecución, operación, resultado, duración, estado HTTP si corresponde, código y recurso opaco. Las categorías son Funcionamiento, Errores, Migraciones, Optimización e Integridad. Las consultas de salud no crean sesiones ni entradas de uso. Los argumentos originales, nombres de archivo, direcciones y credenciales quedan fuera del registro.

El servidor conserva temporalmente una referencia opaca para evitar repetir la primera foto. Se pierde al caducar la sesión o al reiniciar el servidor. La interfaz retira las referencias antiguas de almacenamiento y limpia el visor al perder el foco.
