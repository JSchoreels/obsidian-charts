import { Chart, ChartConfiguration, SankeyControllerDatasetOptions, registerables } from 'chart.js';
import { SankeyController, Flow } from 'chartjs-chart-sankey';
import './date-adapter/chartjs-adapter-moment.esm.js';
import { MarkdownPostProcessorContext, MarkdownRenderChild, parseYaml, TFile } from 'obsidian';
import { generateInnerColors, renderError } from 'src/util';
import type { ImageOptions } from './constants/settingsConstants';
import type ChartPlugin from 'src/main';
import { appendBestFit } from './regression';
import { generateTableData } from 'src/chartFromTable';
import annotationPlugin from 'chartjs-plugin-annotation'

Chart.register(...registerables, annotationPlugin, SankeyController, Flow);

function getChartStyle(el: HTMLElement): CSSStyleDeclaration {
    // Live Preview can render a block before it is attached to its window.
    return getComputedStyle(el.isConnected ? el : el.ownerDocument.body);
}

function getThemeColors(style: CSSStyleDeclaration): string[] {
    const colors: string[] = [];
    for (let i = 1; ; i++) {
        const color = style.getPropertyValue(`--chart-color-${i}`).trim();
        if (!color) return colors;
        colors.push(color);
    }
}

// I need to refactor this
// Or just rewrite it completely
// It's a mess

export default class Renderer {
    plugin: ChartPlugin;

    constructor(plugin: ChartPlugin) {
        this.plugin = plugin;
    }

    async datasetPrep(yaml: any, el: HTMLElement, themeColors = false): Promise<{ chartOptions: ChartConfiguration; width: string; }> {
        const style = getChartStyle(el);
        let datasets = [];
        if (!yaml.id) {
            const colors = this.plugin.settings.themeable || themeColors ? getThemeColors(style) : [];
            for (let i = 0; yaml.series.length > i; i++) {
                const {title, ...rest} = yaml.series[i];
                const dataset = {
                    label: title ?? "",
                    backgroundColor: yaml.labelColors ? colors.length ? generateInnerColors(colors, yaml.transparency) : generateInnerColors(this.plugin.settings.colors, yaml.transparency) : colors.length ? generateInnerColors(colors, yaml.transparency)[i] : generateInnerColors(this.plugin.settings.colors, yaml.transparency)[i],
                    borderColor: yaml.labelColors ? colors.length ? colors : this.plugin.settings.colors : colors.length ? colors[i] : this.plugin.settings.colors[i],
                    borderWidth: 1,
                    fill: yaml.fill ? yaml.stacked ? i == 0 ? 'origin' : '-1' : true : false, //See https://github.com/phibr0/obsidian-charts/issues/53#issuecomment-1084869550
                    tension: yaml.tension ?? 0,
                    ...rest,
                };
                if (yaml.type === 'sankey') {
                    // colorFrom, colorTo is accepted as object in yaml, but should be function for sankey.
                    if (dataset.colorFrom)
                        (dataset as SankeyControllerDatasetOptions).colorFrom = (c) => yaml.series[i].colorFrom[c.dataset.data[c.dataIndex].from] ?? colors[i] ?? 'green'
                    
                    if (dataset.colorTo)
                        (dataset as SankeyControllerDatasetOptions).colorTo = (c) => yaml.series[i].colorTo[c.dataset.data[c.dataIndex].to] ?? colors[i] ?? 'green'
                    
                }
                datasets.push(dataset);
            }
            appendBestFit(yaml, yaml.labels, datasets, colors.length ? colors : this.plugin.settings.colors);
        }

        let time = yaml.time ? { type: 'time', time: { unit: yaml.time } } : null

        let labels = yaml.labels;

        const color = yaml.textColor || style.getPropertyValue('--text-muted').trim() || Chart.defaults.color;
        const gridColor = style.getPropertyValue('--background-modifier-border').trim() || undefined;

        // Table reads are asynchronous. Another block can render before this chart is created.
        const commonOptions = {
            animation: { duration: 0 },
            color,
            font: { family: style.getPropertyValue('--mermaid-font').trim() || Chart.defaults.font.family },
            plugins: {
                legend: {
                    display: yaml.legend ?? true,
                    position: yaml.legendPosition ?? "top",
                },
            },
            layout: { padding: yaml.padding },
        };

        let chartOptions: ChartConfiguration;

        if (yaml.type == 'radar' || yaml.type == 'polarArea') {
            (chartOptions as ChartConfiguration<"polarArea" | "radar">) = {
                type: yaml.type,
                data: {
                    labels,
                    datasets
                },
                options: {
                    ...commonOptions,
                    scales: {
                        //@ts-ignore
                        r: {
                            ...time,
                            grid: { color: gridColor },
                            pointLabels: { color },
                            beginAtZero: yaml.beginAtZero,
                            max: yaml.rMax,
                            min: yaml.rMin,
                            ticks: {
                                color,
                                backdropColor: gridColor
                            }
                        },
                    },
                }
            };
        } else if (yaml.type == 'bar' || yaml.type == 'line') {
            (chartOptions as ChartConfiguration<"bar" | "line">) = {
                type: yaml.type,
                data: {
                    labels,
                    datasets
                },
                options: {
                    ...commonOptions,
                    indexAxis: yaml.indexAxis,
                    spanGaps: yaml.spanGaps,
                    scales: {
                        y: {
                            min: yaml.yMin,
                            max: yaml.yMax,
                            reverse: yaml.yReverse,
                            ticks: {
                                color,
                                display: yaml.yTickDisplay,
                                padding: yaml.yTickPadding
                            },
                            display: yaml.yDisplay,
                            stacked: yaml.stacked,
                            beginAtZero: yaml.beginAtZero,
                            grid: { color: gridColor },
                            title: {
                                color,
                                display: yaml.yTitle,
                                text: yaml.yTitle
                            }
                        },
                        //@ts-ignore
                        x: {
                            ...time,
                            min: yaml.xMin,
                            max: yaml.xMax,
                            reverse: yaml.xReverse,
                            ticks: {
                                color,
                                display: yaml.xTickDisplay,
                                padding: yaml.xTickPadding
                            },
                            display: yaml.xDisplay,
                            stacked: yaml.stacked,
                            grid: { color: gridColor },
                            title: {
                                color,
                                display: yaml.xTitle,
                                text: yaml.xTitle
                            }
                        }
                    },
                }
            };
        } else if (yaml.type === 'sankey') {
            datasets = datasets.map(dataset => {
                return {
                    ...dataset,
                    data: dataset.data.map((item: object | any[]) => 
                        Array.isArray(item) && item.length === 3 ?
                        {
                            from: item[0],
                            flow: item[1],
                            to: item[2],
                        } : item
                    )
                }
            }) as ChartConfiguration<'sankey'>['data']['datasets'];
            
            (chartOptions as ChartConfiguration<'sankey'>) = {
                type: yaml.type,
                data: {
                    labels,
                    datasets,
                },
                options: commonOptions,
            }
        }else {
            (chartOptions as ChartConfiguration<"pie" | "doughnut" | "bubble" | "scatter">) = {
                type: yaml.type,
                data: {
                    labels,
                    datasets
                },
                options: {
                    ...commonOptions,
                    scales: yaml.type === 'bubble' || yaml.type === 'scatter' ? {
                        x: { ticks: { color } },
                        y: { ticks: { color } },
                    } : undefined,
                    //@ts-ignore
                    spanGaps: yaml.spanGaps,
                }
            };
        }
        return { chartOptions, width: yaml.width };
    }

    async readTable(yaml: any, sourcePath: string) {
        const { metadataCache, vault } = this.plugin.app;
        const file = yaml.file
            ? metadataCache.getFirstLinkpathDest(yaml.file, sourcePath)
            : vault.getAbstractFileByPath(sourcePath) as TFile;
        if (!file) throw new Error('Invalid table file');

        const pos = metadataCache.getFileCache(file)?.sections?.find(section => section.id === yaml.id)?.position;
        if (!pos) throw new Error('Invalid id and/or file');

        const table = (await vault.cachedRead(file)).substring(pos.start.offset, pos.end.offset);
        return generateTableData(table, yaml.layout ?? 'columns', yaml.select);
    }

    async imageRenderer(yaml: string, options: ImageOptions, sourcePath: string): Promise<string> {
        let config = parseYaml(yaml.replace("```chart", "").replace("```", "").replace(/\t/g, '    '));
        if (config.id) {
            const { labels, dataFields } = await this.readTable(config, sourcePath);
            if (!dataFields.length) throw new Error('No matching series in the table');
            config = {
                ...config,
                id: undefined,
                labels,
                series: dataFields.map(({ dataTitle, data }) => ({ title: dataTitle, data })),
            };
        }

        const { chartOptions } = await this.datasetPrep(config, document.body);
        const destination = document.createElement('canvas');
        const chart = new Chart(destination.getContext('2d'), chartOptions);
        try {
            document.body.append(destination);
            await new Promise(resolve => setTimeout(resolve, 250));
            const dataurl = destination.toDataURL(options.format, options.quality);
            return dataurl.substring(dataurl.indexOf(',') + 1);
        } finally {
            chart.destroy();
            destination.remove();
        }
    }

    renderRaw(data: any, el: HTMLElement): Chart | null {
        const destination = el.createEl('canvas');

        if (data.chartOptions) {
            try {
                let chart = new Chart(destination.getContext("2d"), data.chartOptions);
                destination.parentElement.style.width = data.width ?? "100%";
                destination.parentElement.style.margin = "auto";
                return chart;
            } catch (error) {
                renderError(error, el);
                return null;
            }
        } else {
            try {
                let chart = new Chart(destination.getContext("2d"), data);
                return chart;
            } catch (error) {
                renderError(error, el);
                return null;
            }
        }
    }

    async renderFromYaml(yaml: any, el: HTMLElement, ctx: MarkdownPostProcessorContext) {
        this.plugin.app.workspace.onLayoutReady(() => ctx.addChild(new ChartRenderChild(yaml, el, this, ctx.sourcePath)));
    }
}

class ChartRenderChild extends MarkdownRenderChild {
    data: any;
    chart: null | Chart;
    renderer: Renderer;
    ownPath: string;
    el: HTMLElement;

    constructor(data: any, el: HTMLElement, renderer: Renderer, ownPath: string) {
        super(el);
        this.el = el;
        this.data = data;
        this.renderer = renderer;
        this.ownPath = ownPath;
        this.changeHandler = this.changeHandler.bind(this);
        this.reload = this.reload.bind(this);
    }

    async onload() {
        try {
            const data = await this.renderer.datasetPrep(this.data, this.el);
            let x: any = {};
            if (this.data.id) {
                const colors = this.renderer.plugin.settings.themeable ? getThemeColors(getChartStyle(this.el)) : [];
                x.datasets = [];
                const tableData = await this.renderer.readTable(this.data, this.ownPath);
                x.labels = tableData.labels;
                for (let i = 0; tableData.dataFields.length > i; i++) {
                    x.datasets.push({
                        label: tableData.dataFields[i].dataTitle ?? "",
                        data: tableData.dataFields[i].data,
                        backgroundColor: this.data.labelColors ? colors.length ? generateInnerColors(colors, this.data.transparency) : generateInnerColors(this.renderer.plugin.settings.colors, this.data.transparency) : colors.length ? generateInnerColors(colors, this.data.transparency)[i] : generateInnerColors(this.renderer.plugin.settings.colors, this.data.transparency)[i],
                        borderColor: this.data.labelColors ? colors.length ? colors : this.renderer.plugin.settings.colors : colors.length ? colors[i] : this.renderer.plugin.settings.colors[i],
                        borderWidth: 1,
                        fill: this.data.fill ? this.data.stacked ? i == 0 ? 'origin' : '-1' : true : false,
                        tension: this.data.tension ?? 0,
                    });
                }
                appendBestFit(this.data, x.labels, x.datasets, colors.length ? colors : this.renderer.plugin.settings.colors);
                data.chartOptions.data.labels = x.labels;
                data.chartOptions.data.datasets = x.datasets;


            }
            this.chart = this.renderer.renderRaw(data, this.containerEl);
        } catch (error) {
            renderError(error, this.el);
        }
        if (this.data.id) {
            this.renderer.plugin.app.metadataCache.on("changed", this.changeHandler);
        }
        this.renderer.plugin.app.workspace.on('css-change', this.reload);
    }

    changeHandler(file: TFile) {
        const sourcePath = this.data.file
            ? this.renderer.plugin.app.metadataCache.getFirstLinkpathDest(this.data.file, this.ownPath)?.path
            : this.ownPath;
        if (file.path === sourcePath) {
            this.reload();
        }
    }

    reload() {
        this.onunload();
        this.onload();
    }

    onunload() {
        this.renderer.plugin.app.metadataCache.off("changed", this.changeHandler);
        this.renderer.plugin.app.workspace.off('css-change', this.reload);
        this.el.empty();
        this.chart && this.chart.destroy();
        this.chart = null;
    }
}
