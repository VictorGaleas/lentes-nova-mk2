// Botón BLE para los lentes - ESP32 D1 Mini
// Conecta un pulsador entre el pin 18 (D5) y GND. Al presionarlo, avisa a la app.
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

#define SERVICE_UUID "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
#define CHAR_UUID    "6e400003-b5a3-f393-e0a9-e50e24dcca9e"
const int PIN_BOTON = 18;

BLECharacteristic *car;
bool conectado = false;
bool previo = HIGH;
unsigned long ultimo = 0;

class Callbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *s) { conectado = true; }
  void onDisconnect(BLEServer *s) { conectado = false; BLEDevice::startAdvertising(); }
};

void setup() {
  pinMode(PIN_BOTON, INPUT_PULLUP);
  BLEDevice::init("Gafas Guia");
  BLEServer *s = BLEDevice::createServer();
  s->setCallbacks(new Callbacks());
  BLEService *sv = s->createService(SERVICE_UUID);
  car = sv->createCharacteristic(CHAR_UUID, BLECharacteristic::PROPERTY_NOTIFY | BLECharacteristic::PROPERTY_READ);
  car->addDescriptor(new BLE2902());
  sv->start();
  BLEAdvertising *a = BLEDevice::getAdvertising();
  a->addServiceUUID(SERVICE_UUID);
  a->setScanResponse(true);
  BLEDevice::startAdvertising();
}

void loop() {
  bool b = digitalRead(PIN_BOTON);
  if (previo == HIGH && b == LOW && millis() - ultimo > 300) {
    ultimo = millis();
    if (conectado) { uint8_t v = 1; car->setValue(&v, 1); car->notify(); }
  }
  previo = b;
  delay(10);
}
