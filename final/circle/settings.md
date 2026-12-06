# settings

how the projection looks. edit a number, save, and it takes effect within a few seconds (this file is re-read every 5 seconds
while nobody is on the floor; the debug window shows what it read, and complains about names it does not understand).

each setting is a line starting with a dash: the name, an equals sign and the value. anything after a `#` on a line is a note
and is ignored. delete a line to go back to its default. every size is in projector pixels, which is what you see on the floor.

if a change does not show, look at the debug window: it lists the settings it found and any line it could not read.

## the circle round each person

- circle size = 65       # percent. 100 = a circle just clear of the body and arms. lower cuts in, higher is looser
- circle width = 2       # thickness of the white line

## lines, arrows and the frame

- line width = 2         # the lines joining the circles to the question
- arrow width = 4
- arrow size = 8        # the size of the arrow head
- frame width = 2        # the border round the space
- frame inset = 14       # how far in from the edge of the projection the border sits

## the question

- google font =  IBM Plex Sans     # a family from fonts.google.com, for example: Space Grotesk, Playfair Display, DM Mono. needs internet the first time. empty = use the font below
- font = sans-serif
- font size = 24         # height of the letters
- font weight = normal     # bold or normal
- question seconds = 10   # the question stays this long...
- reset seconds = 1     # after the question, the floor must be empty this long before the next round can start (people have to leave and come back)
- seconds per word = 0.8 # ...plus this for every word ("favorite visual artist?" is about 10 seconds)

## ghosts

- still seconds = 20   # a blob that has not moved at all, not even a sway, for this long is taken for a ghost and forgotten (twice as long while a question is on)
- person contrast = 70   # how different from the empty floor something must be, on average, to count as a person. raise it if patches of floor are taken for people, lower it if people in light clothes are missed

## the camera

- camera brightness = 105   # 0-255. how bright the camera picture is made while the projector is black. lower makes the projected light stand out
