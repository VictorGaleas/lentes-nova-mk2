# NOVA - Guía a pie

App Android (Capacitor) de navegación a pie por voz, con botón físico BLE en los lentes (ESP32 D1 Mini).

## 1. Obtener el APK
1. Crea un repositorio en GitHub y sube TODO el contenido de esta carpeta (incluida `.github`).
2. Entra a la pestaña **Actions**, abre la última ejecución "Build APK" y descarga `guia-a-pie-apk` (contiene `app-debug.apk`).
3. Instálalo en el celular (permite "instalar apps de origen desconocido").

## 2. Botón de los lentes
La app captura el botón de tus lentes Bluetooth (el que Android ve como play/pausa o contestar). Solo empareja los lentes con el celular y presiona su botón con la app abierta.
Si al presionarlo no pasa nada, avísame qué hace ese botón (¿pausa música? ¿contesta llamadas?) para ajustarlo.

### Opcional: botón propio con el D1 Mini
1. Abre `esp32/gafas_boton.ino` en Arduino IDE, elige la placa "WEMOS LOLIN D1 MINI ESP32" y súbelo.
2. Conecta un pulsador entre el pin 18 (D5) y GND.

## 3. Primera configuración (con ayuda de alguien que vea)
1. Abre la app y concede los permisos que Android solicite: cámara, ubicación, micrófono y dispositivos cercanos (Bluetooth). La cámara se solicita al iniciar la visión; si la rechazaste, toca **Visión** para volver a intentarlo o habilítala en Ajustes > Aplicaciones > NOVA > Permisos.
2. Empareja los lentes de audio Bluetooth con el celular como unos audífonos normales.
3. Solo si usas el botón del D1 Mini: en **Ajustes** toca "Vincular botón extra" y elige "Gafas Guia".
4. Opcional: pega tu clave de Groq para que el asistente entienda frases más libres.

## Uso
Presiona el botón (o el botón grande de la pantalla), escucha el pitido y di: "llévame a la farmacia", "dónde estoy", "repite" o "cancela".

## Limitaciones de esta versión
- La pantalla debe quedarse encendida (la app la mantiene activa). Falta el servicio en segundo plano.
- Es una guía de apoyo: no sustituye al bastón ni al perro guía.

## Visión y navegación (versión 3)
- Cámara trasera del celular: detecta personas, autos, motos, buses, bicicletas, semáforos (con color), señales de alto, bancas, perros, etc. y NOVA avisa al instante. Los peligros muy cercanos interrumpen la voz de la ruta.
- Necesita internet la primera vez para descargar el modelo de visión.
- Comandos de voz: "llévame a ...", "dónde estoy" (dirección + puntos de referencia), "qué hay delante" (descripción con IA si pones la clave de Groq), "repite", "cancela".
- La ruta es a pie y la más rápida; avisa de cada cruce de calle y si tiene semáforo (datos de OpenStreetMap).
- El celular debe ir con la cámara trasera libre, hacia adelante. El botón "Visión" apaga/enciende la detección para ahorrar batería.


## Corrección de cámara (versión 1.1)
- Se añadió la autorización de cámara del WebView para que Android muestre la solicitud de permiso y permita `getUserMedia`.
- La aplicación ahora muestra el estado/error de cámara y permite reintentar desde el botón **Visión**.
- La cámara es opcional: si no se concede, las funciones de GPS y navegación siguen disponibles.
