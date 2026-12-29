# Biblioteca de imágenes Pixabay

## Componentes

- `admin-auth`: función existente que solicita el OTP al correo administrativo.
- `pixabay-search`: busca imágenes en Pixabay y guarda resultados durante 24 horas.
- `pixabay-import`: descarga la imagen desde Pixabay y la guarda en el bucket público `evidencias`, además de registrar su atribución en `public.pixabay_imports`.

## Requisitos de Edge Functions

Los secretos necesarios son:

- `PIXABAY_API_KEY` (ya configurado en DATABASEJV).
- `SUPABASE_URL` (variable estándar de Supabase).
- `SUPABASE_SECRET_KEYS` (clave secreta de servidor; nunca copiar al HTML ni al repositorio).

No agregues claves privadas al código fuente.

## Despliegue desde Supabase Dashboard

Crear o actualizar las funciones desde **Edge Functions → Deploy a new function → Via Editor**. Copiar el contenido de cada archivo `index.ts` correspondiente.

Para `pixabay-search` y `pixabay-import`, mantener **Verify JWT with legacy secret = ON**. Además, cada función vuelve a validar el token consultando Supabase Auth y compara el correo confirmado y el identificador fijo del usuario administrador. `admin-auth` mantiene `verify_jwt = false` porque es el punto público que solicita el código OTP y aplica su propia restricción de origen y correo.

La configuración de `verify_jwt = false` está documentada también en `supabase/config.toml`.

## Pruebas necesarias antes de publicar el HTML

1. Iniciar sesión administrativa desde la página de prueba del branch con el OTP enviado al correo autorizado.
2. Buscar una imagen y confirmar que los resultados llegan desde Pixabay.
3. Repetir una búsqueda idéntica dentro de 24 horas y confirmar que indica uso de caché.
4. Importar una imagen y comprobar que aparece en `evidencias/preguntas/pixabay/`.
5. Verificar que existe el registro de atribución en `public.pixabay_imports`.
6. Comprobar que una solicitud sin token, con token de otro usuario o desde otro origen es rechazada.
7. Confirmar que una imagen importada queda guardada en la pregunta sin volver a descargarla desde Pixabay.

## Alcance de seguridad

Estas dos funciones protegen las operaciones de búsqueda e importación de Pixabay. No equivalen todavía a una migración completa del acceso administrativo del portal: la auditoría encontró políticas públicas preexistentes que permiten operaciones anónimas sobre `app_state`, `students`, `teachers` y objetos del bucket `evidencias`, además de llamadas directas desde el HTML. No se deben retirar esas políticas sin migrar primero los flujos legítimos de alumnos, docentes y administración.

El HTML del branch no debe publicarse en `main` hasta que las dos funciones estén desplegadas y estas pruebas se completen. La sustitución global del acceso administrativo debe esperar a la protección integral de los datos y operaciones existentes.
