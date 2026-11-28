# Funciones sin modelo

Se resuelven con reglas en el servidor (`server/funciones/`): no gastan Claude y no van a Gemini ni OpenRouter.
Sirven por chat, voz, /m, Telegram (texto libre) y Atajo. Las respuestas se tratan como privadas.
En modo Chat no se hacen acciones.

## Buenos días
- "Buenos días, Jarvis"
- "Mi comuna es Valdivia" (se dice una vez)

Dice el clima de hoy (Open-Meteo, sin clave; solo se le envía la comuna o sus coordenadas), las pruebas y pendientes
de Classroom de los próximos 7 días si ya hay datos leídos, y los recordatorios de hoy. En el Atajo y en Telegram,
del colegio solo se dice cuántas cosas hay.

## Recordatorios
- "Recuérdame el jueves a las 5 llevar el libro"
- "Mañana a las 8 recuérdame estudiar"
- "Recuérdame en 20 minutos sacar la ropa"
- "Recuérdame el 3 de diciembre pagar la cuota"
- "Mis recordatorios", "qué recordatorios tengo mañana"
- "Borra el recordatorio 2", "borra el último recordatorio", "borra el recordatorio del libro", "borra todos los recordatorios"

Zona America/Santiago. Sin "de la mañana/tarde": de 1 a 6 es la tarde; de 7 a 10, la próxima que venga.
Sin hora: 08:00 (si es para hoy, 18:00). Jarvis confirma lo que entendió. El aviso llega por push y/o Telegram;
si no hay ningún canal, se reintenta. Con Render dormido sale al despertar, una vez, como "atrasado".

## Notas (1,0 a 7,0)
- "Me saqué un 5,8 en mate", "me saqué un 6,2 en historia que vale 30%"
- "¿Cuál es mi promedio?", "¿cuál es mi promedio de mate?"
- "¿Cuánto necesito en la próxima para promediar 6?" (sin ramo, usa el de la última nota)
- "Mis notas", "mis notas de historia"
- "Borra la última nota", "corrige la última nota a 6,1"

Con ponderaciones, las notas sin porcentaje se reparten lo que falta hasta 100. "Cuánto necesito" no cuenta
el redondeo a favor. El promedio general es el promedio de los promedios de cada ramo.

## Listas
- "Anota cartulina en la lista de compras", "agrega pegamento y tijeras a la lista del colegio"
- "¿Qué hay en la lista de compras?", "muéstrame mi lista"
- "Borra cartulina de la lista", "vacía la lista de compras"

Hay que decir "lista". Sin nombre es la de compras. Varias cosas se separan con coma o "y".
Música, playlists, Spotify, YouTube y Classroom quedan fuera. Sin panel.

## Mesada y gastos (pesos chilenos)
- "Gasté 2.000 en el kiosco", "gasté dos lucas en micro", "me dieron 10 mil"
- "¿Cuánto me queda?", "¿cuánto gasté esta semana?" (también hoy, ayer, este mes)
- "Borra el último gasto", "borra el último ingreso"
- "Mi mesada es de 10 mil los viernes", "mi mesada es de 20 lucas el 5 de cada mes", "me llegó la mesada", "quita la mesada"

Montos enteros: "2.000", "$1.500", "2 mil", "mil quinientos", "dos lucas", "una luka", "quina" (5.000), "gamba" (100).
Un número menor que 100 sin "$", "pesos" o "lucas" no se registra, ni lo que hable de horas, minutos, tiempo,
batería o datos. La mesada es manual; se suma sola solo si se da monto y día, a partir del día siguiente.
Saldo = ingresos + mesadas sumadas - gastos.

## Modo estudio
- "A estudiar 25 minutos", "estudiemos 40 minutos de mate", "pomodoro" (25 y 5 de descanso)
- "¿Cuánto me queda?" (solo con una sesión en marcha), "terminé de estudiar", "cancela el estudio"
- "¿Cuál es mi racha?"

El aviso del final es un recordatorio normal; con el PC encendido también pone su temporizador, y el Atajo recibe
`temporizador_min`. "A estudiar" o "modo estudio" sin minutos siguen lanzando la escena, que además registra 50
minutos. La racha son días seguidos (hora de Chile) con al menos una sesión completa. En /m la cuenta regresiva está
en "Estudiar". No hay pausa. Cancelar no detiene un temporizador ya puesto en el PC o el iPhone.

## Horario de clases
- "¿Qué me toca mañana?", "¿qué tengo el jueves?", "¿a qué hora entro mañana?", "¿cuándo tengo historia?"
- "El lunes tengo matemática de 8 a 9:30 y lenguaje de 9:45 a 11" (reemplaza solo lo que se cruza en hora)
- "Para educación física llevo buzo", "¿qué tengo que llevar mañana?"
- "Estoy de vacaciones", "volví a clases"

También se carga en /m, en Más, Horario: a mano, o pegando el texto para que lo lea Claude en el PC y luego
confirmarlo; también sirve una foto del horario. "Qué llevar" incluye la lista "colegio". De 1 a 6 se entiende la tarde. Sale en "buenos días". Es contenido escolar: la respuesta no queda en
la conversación, y al Atajo y a Telegram solo va cuántas clases hay. "¿Qué tengo mañana?" no es del horario.

## Fotos de estudio y apuntes
En /m, hoja Estudiar: elija materia y "Explicar" o "Apunte", y toque "Foto".
- "Explícame esta foto", "guárdala como apunte de historia"
- "¿Qué decía la foto de historia?", "mis apuntes de química"

La lee solo Claude en su PC (nunca Gemini, Groq ni otros). La foto se reduce en el teléfono (sin EXIF ni GPS), se
guarda cifrada y se borra al leerla; sin leer, caduca a los 30 días. Con el PC apagado queda en espera. El texto
queda cifrado hasta que lo borre. En el Atajo y en Telegram no viaja contenido. Requiere la app del PC actualizada.

## Repaso por voz
- "Pregúntame de historia", "hazme preguntas de biología"
- Durante el repaso: "no sé", "paso", "repite", "¿cuál era la respuesta?", "terminamos", "basta"

Al pedirlas, Claude usa también los apuntes de fotos de esa materia.
Usa las tarjetas pendientes de Repaso; si no hay, las pide a Claude en el PC (hay que repetir la frase al rato).
Corrige sin modelo, por palabras clave y números; si duda, pregunta si cuenta. La fallada vuelve una vez al final y la
nota cuenta el primer intento. Otra orden o una frase muy larga sale del repaso; caduca a los 5 minutos. Solo web y PC.
Ni las preguntas ni lo que usted contesta se guardan en la conversación.
