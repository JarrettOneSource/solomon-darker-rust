//! Startup text is rasterized at display resolution before the game's fonts load.

use solomon_graphics::{BlendMode, Quad, Renderer, Texture};
use wasm_bindgen::JsCast;
use web_sys::{CanvasRenderingContext2d, Document, HtmlCanvasElement};

pub struct Text {
    canvas: HtmlCanvasElement,
    context: CanvasRenderingContext2d,
    entries: Vec<Entry>,
}

struct Entry {
    id: String,
    text: String,
    size: f32,
    density: f32,
    width: Option<f32>,
    texture: Texture,
    logical_size: [f32; 2],
}

pub struct Style {
    pub size: f32,
    pub density: f32,
    pub max_width: Option<f32>,
    pub wrap: bool,
    pub tint: u32,
}

impl Text {
    pub fn new(document: &Document) -> Result<Self, String> {
        let canvas: HtmlCanvasElement = document
            .create_element("canvas")
            .map_err(|e| format!("loader text canvas: {e:?}"))?
            .dyn_into()
            .map_err(|_| "loader text canvas is not a canvas")?;
        let context = canvas
            .get_context("2d")
            .map_err(|e| format!("loader text context: {e:?}"))?
            .ok_or("loader text context unavailable")?
            .dyn_into()
            .map_err(|_| "loader text context is not 2D")?;
        Ok(Self { canvas, context, entries: Vec::new() })
    }

    pub fn paint(
        &mut self,
        renderer: &mut Renderer,
        id: &str,
        text: &str,
        center: [f32; 2],
        style: Style,
    ) -> Result<[f32; 4], String> {
        let index = self.entries.iter().position(|entry| entry.id == id);
        let current = index.and_then(|index| self.entries.get(index));
        if !current.is_some_and(|entry| {
            entry.text == text
                && entry.size == style.size
                && entry.density == style.density
                && entry.width == style.max_width
        }) {
            let font = format!("{}px Arial, Helvetica, sans-serif", style.size * style.density);
            self.context.set_font(&font);
            let max_width = style.max_width.map(|width| f64::from(width * style.density));
            let mut lines = Vec::new();
            for paragraph in text.split('\n') {
                let mut line = String::new();
                for word in paragraph.split_whitespace() {
                    let candidate =
                        if line.is_empty() { word.to_owned() } else { format!("{line} {word}") };
                    if let Some(width) = max_width
                        && style.wrap
                        && !line.is_empty()
                        && self.measure(&candidate)? > width
                    {
                        lines.push(line);
                        line = word.to_owned();
                    } else {
                        line = candidate;
                    }
                }
                lines.push(line);
            }
            // File names and error URLs may contain no whitespace.
            for line in &mut lines {
                if let Some(width) = max_width
                    && self.measure(line)? > width
                {
                    while !line.is_empty() && self.measure(&format!("{line}…"))? > width {
                        line.pop();
                    }
                    line.push('…');
                }
            }
            let mut width = 0.0_f64;
            for line in &lines {
                width = width.max(self.measure(line)?);
            }
            let line_height = f64::from(style.size * style.density) * 1.3;
            let width = width.ceil() as u32 + 4;
            let height = (line_height * lines.len() as f64).ceil() as u32 + 4;
            self.canvas.set_width(width);
            self.canvas.set_height(height);
            self.context.set_font(&font);
            self.context.set_text_align("center");
            self.context.set_text_baseline("alphabetic");
            self.context.set_fill_style_str("#ffffff");
            for (index, line) in lines.iter().enumerate() {
                self.context
                    .fill_text(
                        line,
                        f64::from(width) / 2.0,
                        2.0 + f64::from(style.size * style.density) + index as f64 * line_height,
                    )
                    .map_err(|e| format!("loader text paint: {e:?}"))?;
            }
            let pixels = self
                .context
                .get_image_data(0.0, 0.0, f64::from(width), f64::from(height))
                .map_err(|e| format!("loader text pixels: {e:?}"))?
                .data();
            // Uploading binds a texture, so finish the current artwork batch first.
            renderer.flush();
            let texture = renderer.upload_rgba(width, height, &pixels.0)?;
            let entry = Entry {
                id: id.to_owned(),
                text: text.to_owned(),
                size: style.size,
                density: style.density,
                width: style.max_width,
                texture,
                logical_size: [width as f32 / style.density, height as f32 / style.density],
            };
            if let Some(index) = index {
                renderer.destroy_texture(&self.entries[index].texture);
                self.entries[index] = entry;
            } else {
                self.entries.push(entry);
            }
        }
        let entry = &self.entries[index.unwrap_or(self.entries.len() - 1)];
        let [width, height] = entry.logical_size;
        let bounds = [
            ((center[0] - width / 2.0) * style.density).round() / style.density,
            ((center[1] - style.size) * style.density - 2.0).round() / style.density,
            width,
            height,
        ];
        renderer.draw(
            &entry.texture,
            Quad {
                source: [0.0, 0.0, entry.texture.width, entry.texture.height],
                destination: bounds,
                tint: [
                    f32::from((style.tint >> 16) as u8) / 255.0,
                    f32::from((style.tint >> 8) as u8) / 255.0,
                    f32::from(style.tint as u8) / 255.0,
                    1.0,
                ],
                blend: BlendMode::Normal,
            },
        );
        Ok(bounds)
    }

    fn measure(&self, text: &str) -> Result<f64, String> {
        self.context
            .measure_text(text)
            .map(|metrics| metrics.width())
            .map_err(|e| format!("loader text measurement: {e:?}"))
    }

    pub fn texture_count(&self) -> usize {
        self.entries.len()
    }

    pub fn destroy(&mut self, renderer: &Renderer) {
        for entry in self.entries.drain(..) {
            renderer.destroy_texture(&entry.texture);
        }
    }
}
