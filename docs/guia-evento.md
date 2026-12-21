# Guía del evento

Para quien monta y maneja el karaoke el día de la boda. No hace falta saber programar.

## Qué se necesita

- PC con Windows conectado a la TV y al sonido, con Chrome.
- Tablet para los invitados.
- Celular para manejar el karaoke.
- Opcional: otra pantalla para el teleprompter.
- Un wifi al que se conecten todos. Los wifi "de invitados" a veces impiden que los equipos se vean entre sí; en ese caso usa un router propio o el punto de acceso de un celular.
- Cargadores para la tablet y el celular.

## Unos días antes

Haz esto **con internet**, porque la primera vez cada dispositivo tiene que descargar la app.

- [ ] Instalar el lanzador en el PC, desde [Releases](https://github.com/juanse0329/Karaoke-Boda-Aleja-y-Juanse/releases), y elegir la carpeta de videos. Si Windows pregunta por el acceso a la red o por un certificado, responde *Permitir* y *Sí*.
- [ ] Abrir la app en la tablet y el celular con Chrome, e instalarla: menú ⋮ → *Agregar a pantalla principal*.
- [ ] Abrir la TV desde el lanzador y cantar una canción completa en cada modo, Nube y LAN.
- [ ] Reproducir un video del PC y uno de YouTube.
- [ ] Desconectar el internet, pasar a LAN y cantar un video del PC.
- [ ] Tener a mano la contraseña de Admin.
- [ ] Decidir el modo del día:

| Situación en el lugar | Modo |
|---|---|
| Internet estable | Nube |
| Internet lento o que se cae | LAN |
| Sin internet | LAN, solo con videos del PC |

## Montaje

1. **Conecta** el PC, la tablet y el celular al mismo wifi.
2. **Abre el lanzador** en el PC y espera a que diga *Todo en línea*. Si no enciende solo, toca *Encender servidores*.
3. **Toca *Iniciar karaoke*.** La TV se abre en pantalla completa.
4. **En la TV, toca *Activar Pantalla y Audio*.** Es obligatorio: hasta que lo hagas, la TV no obedece al celular ni suena.
5. **En la tablet y el celular**, escanea su código en el lanzador. Si un código se ve cortado, maximiza la ventana del lanzador.
6. **En el celular**, escribe la contraseña y abre *Conexión (Nube / LAN)*. Elige el modo y revisa que el punto quede verde.
7. **En la tablet**, toca *Pantalla completa*. Así tampoco se apaga la pantalla.
8. **Haz una prueba** con una canción y borra el historial cuando termines.

### Si aparece un aviso de seguridad

En modo LAN el PC usa un certificado propio que la tablet y el celular no conocen. Hay que aceptarlo una vez en cada dispositivo:

1. En el lanzador abre *¿Un dispositivo no se conecta?* y escanea ese código. También puedes escribir la dirección que muestra, por ejemplo `https://192.168.1.50:8443`.
2. Toca *Configuración avanzada → Continuar*.
3. Debe salir "Este dispositivo ya puede conectarse". Vuelve a la app.

Si el PC cambia de red, la dirección cambia y hay que repetirlo.

## Durante la fiesta

1. Un invitado busca su canción en la tablet y escribe su nombre.
2. La TV muestra **¡Prepárate!** con el nombre de quien sigue.
3. Cuando la persona esté lista, toca **Play** en el celular o *Iniciar canción en TV* en la tablet.
4. Al terminar salen los aplausos y luego el siguiente turno.

Si prefieres no dar Play cada vez, marca *Iniciar videos automáticamente* en Admin.

**No cambies de modo con gente en la fila.** Nube y LAN guardan filas separadas: al cambiar, los anotados no pasan al otro modo. Si toca hacerlo, toma antes una foto de la fila.

## Si algo falla

| Qué pasa | Qué hacer |
|---|---|
| La TV no responde al celular | Toca *Activar Pantalla y Audio* en la TV. Luego revisa que ambos estén en el mismo modo. |
| La TV no suena | Revisa el volumen en Admin, el botón de silencio, el volumen de Windows y la salida de audio. |
| Una canción se salta sola | El dueño del video no permite usarlo fuera de YouTube. La app bloquea ese canal; busca otra versión. |
| "Error buscando en YouTube" | Se acabó el límite diario o falló el internet. Las canciones del PC y del catálogo siguen saliendo. |
| "Servidor LAN: sin respuesta" | Mira el lanzador. Compara su dirección con la de Admin → Conexión, corrígela y toca *Guardar y probar servidor*. Si sigue igual, acepta el certificado. |
| "La IP cambió" en el lanzador | Vuelve a escanear los códigos en la tablet y el celular. |
| "El puerto 8443 está ocupado" | Quedó abierto el servidor anterior de `D:\KaraokeBoda`. Ciérralo y toca *Reintentar*. |
| Se cae el internet en modo Nube | Pasa a LAN en el celular. Los dispositivos que no reciban el cambio hay que pasarlos a mano: ojo → Admin → Conexión. |
| Un dispositivo se ve raro o desactualizado | Admin → Conexión → *Actualizar solo este dispositivo*. |
| La canción se quedó pegada | *Detener y turno* pasa al siguiente. *Cancelar canción* vuelve a la pantalla de espera. |

## Al terminar

1. Sal de la TV con `Alt` + `F4`.
2. Cierra el lanzador. Los servidores se apagan solos.
